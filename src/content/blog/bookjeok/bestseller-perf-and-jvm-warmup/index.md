---
visible: true
title: "우리 서비스의 상품 하나가 갑자기 대박 난다면? — 상품 상세 482 TPS에서 14,826 TPS까지"
description: "인기 상품 하나에 트래픽이 몰리는 상황을 가정하고, 베스트셀러 상품 상세 조회를 DB 인덱스·2계층 캐시·필터·JVM 옵션·자체 HTTP 웜업으로 482 TPS에서 14,826 TPS까지 끌어올린 기록입니다."
heroImage: "./thumbnail.png"
date: 2026-12-27 21:37:23
tags:
  - 북적북적
  - 성능최적화
  - 캐시
  - Caffeine
  - Redis
  - JVM
  - Warm-up
series: "북적북적 개발기"
---

얼마 전 [카카오톡 선물하기에서 '라부부(LABUBU)' 한정판 키링 판매에 20만 명이 몰리며 접속 지연이 발생한 기사](https://www.sedaily.com/article/14089772)를 보았습니다. 대규모 트래픽을 다루는 커머스 플랫폼조차 단 하나의 인기 상품에 요청이 집중되면 순식간에 병목이 드러납니다.

문득 이런 생각이 들었습니다. **"만약 우리 서점 서비스(북적북적)에서도 특정 베스트셀러 상품 하나가 갑자기 엄청나게 잘 팔린다면 어떨까?"**

이 가정에서 출발해 상품 상세 조회(`GET /api/v1/products/{productId}`) 하나에 부하를 집중시켜 보았습니다. 결과는 482 TPS에서 커넥션 고갈과 실패 39,460건이었습니다. 이 글은 가장 큰 병목부터 하나씩 걷어내며 **20초 피크 14,826 TPS(100초 연속 12,134 TPS)**까지 끌어올리고, 배포 직후 첫 10초의 JVM 콜드 스타트 지연(**p95 2,556ms → 26.6ms**)까지 해소한 전 과정을 담고 있습니다.

---

## 1. 문제 가정과 실험 설계: 핫키 트래픽과 배포 직후 콜드 스타트

실제 이커머스 트래픽은 모든 상품에 고르게 퍼지지 않습니다. 화제의 신간이나 베스트셀러 1위처럼 **상품 단 하나에 요청이 집중되는 핫키(Hot Key) 패턴**이 언제든 발생할 수 있습니다.

우리 서비스에서도 이런 상황이 벌어졌다고 가정하고, 상품 100만 건이 적재된 로컬 단일 머신 환경(앱 컨테이너 3 vCPU 제한)에서 인기 1위 상품 상세 페이지(`GET /api/v1/products/{productId}`) 하나에 k6 부하를 몰아넣었습니다. 처음부터 캐시와 JVM 옵션을 한꺼번에 넣지 않고, **가장 큰 병목 하나를 제거한 뒤 부하를 올려 다음 병목을 드러내는 방식**으로 검증했습니다.

또한 정상 구간 처리량을 끌어올린 뒤에도 **배포 직후 몇 초 동안만 p95가 수 초로 튀는 콜드 스타트 문제**가 남아 있었기 때문에, 정상 구간 최적화와 기동 직후 예열을 한 흐름으로 함께 풀었습니다.

![베스트셀러 상품 상세 조회: 계층별 병목 제거 추이](bottleneck-progression.png)

---

## 2. 1단계 병목(DB · Redis): 쿠폰 대상 풀스캔과 17만 번의 SELECT

초당 200건의 가벼운 부하만 걸었는데도 p95 응답 시간이 831ms까지 치솟았습니다. 원인을 추적해 보니 가장 먼저 무너진 지점은 상품 정보 자체가 아니라, 상세 화면에서 함께 불러오던 **적용 가능한 쿠폰 대상 조회**였습니다.

### 복합 인덱스로 테이블 풀스캔 제거

상품 상세 요청마다 `coupon_target` 테이블을 `target_type`, `target_id`, `deleted_at` 조건으로 조회했지만, 이 조합에 맞는 복합 인덱스가 없어 매 요청 테이블 풀스캔이 일어나고 있었습니다. 쿼리 조건 순서에 맞춰 복합 인덱스를 추가했습니다.

```sql
-- src/main/resources/db/migration/V93__add_coupon_target_lookup_index.sql
ALTER TABLE coupon_target
    ADD INDEX idx_coupon_target_type_id_deleted (target_type, target_id, deleted_at);
```

복합 인덱스 하나로 초당 200건 부하에서 스캔 행이 **1,000행에서 1행**으로 줄었고, p95 응답 시간은 **831ms에서 19ms(-98%)**로 떨어졌습니다.

### L2 Redis 1분 캐시로 반복 SELECT 차단

인덱스만으로는 초당 1,000건 부하를 버티지 못했습니다. 풀스캔은 사라졌지만 요청 1건마다 `coupon_target` 2회·`product_category` 1회 조회가 반복되면서 DB 커넥션 풀이 빠르게 고갈됐습니다. 처리량은 **482 req/s**에 머물렀고, p95 **1,857ms**, 실패 **39,460건**이 쏟아졌습니다.

쿠폰 대상 목록은 초 단위로 바뀌는 데이터가 아니므로, 상품·카테고리 쿠폰 대상 목록을 **Redis에 1분간 캐싱**하는 계층을 넣었습니다. 동시에 Redis 장애나 역직렬화 손상, `null` 원소 혼입이 발생해도 예외를 터뜨리지 않고 DB 조회로 폴백하도록 방어 로직을 함께 두었습니다.

- DB SELECT: **175,327회 → 14회**
- 처리량: **482 req/s → 1,000 req/s**
- p95: **1,857ms → 33ms**, 실패: **39,460건 → 0건**

### L1 Caffeine 1초 로컬 캐시로 Redis 왕복 줄이기

부하를 초당 5,000건으로 올리자 이번에는 DB가 아니라 **매 요청의 Redis 네트워크 왕복과 활성 쿠폰 검증 조회**가 3 vCPU를 대부분 점유했습니다. 핫키 상품 1건을 초당 5,000번 조회하는데 매번 네트워크를 타는 것은 낭비였습니다.

인스턴스 메모리에 최종 활성 쿠폰 ID 목록을 **1초(최대 10,000건)** 보관하는 Caffeine 로컬 캐시를 앞단에 붙였습니다.

```java
// src/main/java/com/book/core/coupon/infrastructure/cache/CaffeineProductCouponIdCache.java
@Override
public List<Long> getCouponIds(final Long productId, final Supplier<List<Long>> loader) {
    // 같은 상품의 동시 캐시 미스는 원본을 한 번만 조회합니다.
    return couponIds.get(productId, (final Long key) -> loader.get());
}
```

`Cache.get(key, loader)`의 내장 Single-Flight 덕분에 1초 만료 순간에 수천 건이 몰려도 원본 조회는 한 번만 일어납니다. 초당 5,000건 부하에서 처리량은 **1,377 → 3,969 req/s(2.9배)**로 뛰고, 요청당 CPU 시간은 **1,511 → 517µs/req(-66%)**로 줄었습니다.

---

## 3. 2단계 병목(응답 구조 · L1 캐시): 재고 분리와 상품 상세 2계층 캐시

쿠폰 조회 병목을 걷어내고 나니, 다음으로 눈에 들어온 것은 상품 상세 응답 자체의 구조와 캐시 계층이었습니다.

### 변동 주기가 다른 재고(`stockQuantity`)를 별도 API로 분리

상품 제목·설명·저자는 거의 변하지 않지만, **재고 수량은 주문마다 실시간으로 변합니다.** 둘이 하나의 응답에 묶여 있으면 정적인 상품 상세까지 재고의 짧은 수명에 끌려다녀 길게 캐싱할 수 없습니다.

프론트엔드에서 재고를 별도 API로 읽도록 먼저 배포해 하위 호환을 맞춘 뒤, 상품 상세 응답에서 `stockQuantity`를 덜어내고 `/stock` API로 분리했습니다.

### 상품 상세에도 L1 Caffeine 1초 캐시 추가

상품 상세는 이미 Redis 캐시(24시간, SWR + 부재 상품 캐싱)를 쓰고 있었지만, 초당 5,000건 이상 핫키가 몰리면 **Redis 직렬화·역직렬화와 루프백 왕복 자체**가 여전히 CPU를 잡아먹었습니다.

기존 `RedisProductDetailCache` 앞단에 1초 TTL·최대 10,000건 `CaffeineProductDetailCache`를 감싸 2계층 캐시로 구성하고, 두 Caffeine 캐시 모두 Micrometer 지표로 적중률과 축출 수를 관측할 수 있게 했습니다. 초당 5,000건 기준 p95는 **97ms → 84ms(-13%)**, 요청당 CPU는 **356 → 241µs/req(-32%)**까지 줄었습니다.

![최종 상품 상세 조회 파이프라인과 2계층 캐시 구조](layered-cache-architecture.png)

---

## 4. 3단계 병목(필터 · 로깅 · JVM): I/O를 걷어내니 드러난 CPU 오버헤드

DB와 Redis I/O를 거의 없애고 부하를 5,000~8,000 req/s 구간으로 밀어 올리자, 평소에는 I/O 지연 뒤에 가려져 보이지 않던 **프레임워크 필터·로깅·JVM 객체 비용**이 병목 최상단으로 올라왔습니다.

### Spring Security 요청 필터 세부 메트릭 비활성화

초당 5,000건 부하에서 애플리케이션 코드 비중이 줄어들자, 요청마다 Spring Security 필터 체인 각 단계를 기록하던 관측 메트릭 비용이 눈에 띄게 커졌습니다. HTTP 전체 메트릭과 인증·인가 핵심 메트릭은 유지하되, 요청당 필터 체인 세부 관측만 끄는 쪽을 선택했습니다. 이 조정만으로 초당 5,000건에서 p95가 **273ms → 97ms(-65%)**, CPU가 **397 → 356µs/req(-10%)**로 감소했습니다.

### `UUID.randomUUID()`의 `SecureRandom` 락 경합 제거

부하를 초당 8,000건 이상으로 올리자 이번에는 요청마다 추적 ID를 발급하던 `RequestMdcFilter`에서 스레드 경합이 나타났습니다. `UUID.randomUUID()`는 내부적으로 `SecureRandom` 동기화 락을 타기 때문에, 초당 수천 개의 요청 스레드가 동시에 진입하면 CPU가 대기 비용으로 새어 나갑니다.

요청 추적 ID는 암호학적 난수가 필요하지 않으므로 `ThreadLocalRandom.current().nextLong()` 2개를 `HexFormat`으로 조합해 락 없는 128비트 ID를 만들도록 바꿨습니다. 외부에서 들어오는 `X-Request-Id` 헤더에는 64자·허용 문자 검증을 추가해 로그 인젝션도 함께 차단했습니다.

```java
// src/main/java/com/book/common/filter/RequestMdcFilter.java
private static String resolveRequestId(final HttpServletRequest request) {
    final String header = request.getHeader(REQUEST_ID_HEADER);
    if (isValidRequestId(header)) {
        return header;
    }
    final ThreadLocalRandom random = ThreadLocalRandom.current();
    return HEX_FORMAT.toHexDigits(random.nextLong()) + HEX_FORMAT.toHexDigits(random.nextLong());
}
```

### 정상 요청 로그 레벨 분리와 `AsyncAppender` 전환

초당 1만 건에 가까운 정상 요청이 동기 `ConsoleAppender`로 `INFO` 로그를 찍으면, 요청 스레드가 표준 출력 락 앞에서 줄을 서게 됩니다. 운영 추적에 꼭 필요한 오류(`status >= 400`)와 지연 요청(`>= 500ms`)만 `INFO`로 남기고 빠른 정상 요청은 `DEBUG`로 내린 뒤, `logback-spring.xml`에 `AsyncAppender`(큐 크기 `8192`)를 적용했습니다. 필터와 로깅 최적화만으로 초당 8,000건에서 p95가 **92ms → 25ms(-73%)**, CPU가 **299 → 239µs/req(-20%)**로 줄었습니다.

### Java 25 Compact Object Headers 적용

애플리케이션 계층의 락과 동기 출력을 정리한 뒤, JVM 메모리 레이아웃 비용을 줄일 여지가 있는지 확인했습니다. `Dockerfile` 실행 옵션에 Java 25의 `-XX:+UseCompactObjectHeaders`를 추가해 객체 헤더 크기를 줄였고, ABBA 4회 교차 측정에서 **평균 CPU 20% 감소**, 초당 5,000건 기준 p95 **94ms → 72ms(-23%)** 효과를 확인했습니다.

---

## 5. 마지막 빈틈: 배포 직후 10초 p95 2,556ms와 JVM 자체 HTTP 웜업

정상 구간 처리량을 14,000 TPS 넘게 끌어올렸지만, 배포 시나리오를 가정해 보니 결정적인 빈틈이 하나 남아 있었습니다. 새 컨테이너가 뜨자마자 트래픽을 받으면 **지연 클래스 로딩·JIT 미컴파일·프레임워크 첫 초기화**가 실제 사용자 요청 스레드에 고스란히 몰리는 문제입니다.

로컬 Docker 환경(arm64, 앱 컨테이너 2코어·2GB)에서 컨테이너가 Ready 상태가 되자마자 조회 API 14종에 초당 200건 부하를 보내 보았습니다. 안정 구간(40~100초) p95는 **9.3ms**인데, **처음 10초 p95는 2,556ms**, **처음 1초 p95는 3,072ms**, 200ms 초과·누락 비율은 **19.5%(누락 160건)**까지 치솟았습니다.

### 1차 가설 실패: Java 25 AOT Cache 단독은 초반 지연을 줄이지 못했다

처음에는 Java 25의 AOT Cache(JEP 483/515)로 클래스 로딩과 메서드를 미리 준비하면 초반 지연도 함께 사라질 것이라 기대했습니다. 개발 서버 로그 50,395건의 호출 비율을 참고해 조회 API 14종으로 AOT Cache를 학습시킨 뒤, 10쌍(각 100초, 200 RPS) 교차 측정을 진행했습니다.

![AOT Cache 단독 비교 Grafana 대시보드 (10쌍 중앙값)](grafana-aot-only.png)

| 지표 (10쌍 중앙값) | 캐시 없음 | AOT Cache 단독 | 캐시가 빠른 쌍 |
| --- | ---: | ---: | ---: |
| **앱 시작 시간 (Ready)** | 13.5초 | **8.9초** (-34%) | **10 / 10** |
| **0~40초 p95 (주 지표)** | 1,669ms | 2,064ms (+22%) | **0 / 10** |
| **0~40초 200ms 초과·누락** | 20.3% | 27.7% | **0 / 10** |
| **40~100초 p95** | 9.3ms | 8.9ms | 5 / 10 |

결과는 예상과 달랐습니다. AOT Cache는 **앱 시작 시간(13.5초 → 8.9초)**은 10쌍 모두 확실히 줄였지만, 정작 해결하려는 **Ready 직후 초반 지연은 10쌍 모두 오히려 길어졌습니다.** GC pause는 캐시가 있는 쪽이 더 짧았고(333ms vs 516ms), 제한된 2코어에서 부하 초반 JIT 컴파일과 요청 처리가 CPU를 나눠 썼을 가능성은 있으나 단정하지 않고 AOT Cache 단독 도입은 보류했습니다.

### 접근 전환: 자체 HTTP 웜업과 Spring Boot 기본 레디니스 게이트

결국 트래픽을 받기 전에 실제 요청 경로를 미리 통과시켜야 했습니다. 메서드를 리플렉션으로 직접 부르면 Tomcat·서블릿 필터·`DispatcherServlet`·Jackson 직렬화 경로가 예열되지 않기 때문에, `ApplicationRunner`(`@Order(Ordered.LOWEST_PRECEDENCE)`) 안에서 `127.0.0.1`로 **자체 HTTP GET 요청(기본 2,000건, 동시성 10, 공개 GET 7종)**을 병렬 전송하는 `AppWarmupRunner`를 구현했습니다.

Spring Boot는 모든 `ApplicationRunner`가 끝나야 `ReadinessState.ACCEPTING_TRAFFIC`을 발행합니다. 이 생명주기를 그대로 활용하면 별도 커스텀 플래그 없이도 **웜업 중 `/actuator/health`와 `/actuator/health/readiness`가 자동으로 `503 OUT_OF_SERVICE`를 반환**하고, 웜업이 끝나야 `200 UP`으로 전환됩니다.

![기동 직후 자체 HTTP 웜업과 레디니스 게이트 동작 흐름](warmup-readiness-flow.png)

운영 사고를 막기 위한 안전장치도 함께 넣었습니다.
- **기본값 꺼짐(`APP_WARMUP_ENABLED=false`)** 및 상대 경로(`/` 시작, `//` 거부) 검증으로 SSRF 차단
- **이중 시간 상한**: 요청 타임아웃 2초, 전체 상한 15초(`invokeAll`), 종료 시 `shutdownNow()` 정리
- **실패 격리 & 메모리 절약**: 404/500·타임아웃이 나도 기동을 중단하지 않고, 응답 본문은 `OutputStream.nullOutputStream()`으로 즉시 비움
- **통합 테스트 검증**: `AppWarmupIntegrationTest`에서 웜업 중 `503` → 완료 후 `200` 전환 확인 (`./gradlew check` 단위 1,586건·통합 261건 통과)

### 웜업 + AOT Cache 병행 결과: 초반 p95 99% 감소, 안정화 18% 단축

![JVM 자체 HTTP 웜업 · AOT Cache 교차 측정 요약 (10회 중앙값)](warmup-benchmark.png)

![앱 웜업 + AOT Cache 비교 Grafana 대시보드 (10회 중앙값)](grafana-app-warmup-aot.png)

| 지표 (10회 중앙값, 200 RPS) | 웜업 없음 | 앱 웜업 단독 | AOT Cache + 앱 웜업 |
| --- | ---: | ---: | ---: |
| **0~10초 p95 (주 지표)** | 2,556ms | **26.6ms (-99%)** | **33.0ms (-99%)** |
| **200ms 초과·누락 비율** | 19.5% (160건) | **0.0% (0건)** | **0.0% (0건)** |
| **앱 시작 시간 (Ready)** | 13.5초 | 13.2초 | **8.7초 (-35%)** |
| **컨테이너 시작 → 응답 안정** | 22.6초 | 22.1초 | **18.5초 (-18%)** |

초반 지연은 앱 웜업이 확실하게 해결했고, 앞서 보류했던 **AOT Cache는 앱 웜업으로 늘어난 준비 시간을 앞단에서 4.5초 이상 회수해 주는 보완 카드**로 조합할 때 비로소 제 역할을 했습니다.

---

## 6. 최종 결과 요약과 트레이드오프·측정 한계

### 단계별 최적화 요약

| 단계 | 핵심 병목 | 적용 전략 | 대표 실측 변화 |
| --- | --- | --- | --- |
| 1. DB · 쿠폰 캐시 | `coupon_target` 풀스캔, 17만 회 SELECT | V93 복합 인덱스 → L2 Redis(1분) → L1 Caffeine(1초) | 1,000 RPS: **482 → 1,000 req/s** (DB 175,327 → 14회), 5,000 RPS: **1,377 → 3,969 req/s** |
| 2. 응답 분리 · L1 캐시 | 실시간 재고가 정적 상품 상세 수명을 제약 | `stockQuantity` `/stock` 분리, 상품 상세 L1 Caffeine(1초) 추가 | 5,000 RPS: p95 **97ms → 84ms**, CPU **356 → 241µs/req(-32%)** |
| 3. 필터 · 로깅 · JVM | Security 메트릭, `UUID.randomUUID()` 락, 동기 로깅 | 메트릭 축소, `ThreadLocalRandom`, `AsyncAppender`, Compact Object Headers | 8,000 RPS p95 **92ms → 25ms**, 최종 20초 피크 **14,826 TPS**(실패 0건) |
| 4. 배포 직후 콜드 스타트 | 기동 직후 0~10초 p95 2,556ms, 누락 160건 | 자체 HTTP 웜업 + 기본 레디니스 게이트(`503 → 200`) + AOT Cache 병행 | 0~10초 p95 **2,556ms → 26.6ms(-99%)**, 누락 0건, 안정화 **22.6초 → 18.5초(-18%)** |

### 상품 상세 최종 부하 테스트 (로컬 3 vCPU, 핫키 1건)

| 시나리오 | 처리량 (TPS) | 평균 (avg) | p95 | p99 | 실패 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 20초 피크 (목표 8,000 req/s) | 8,000 | 1ms | 4ms | 30ms | 0건 |
| 20초 피크 (목표 12,000 req/s) | 11,980 | 2ms | 13ms | 36ms | 0건 |
| **20초 피크 (목표 15,000 req/s)** | **14,826** | **5ms** | **21ms** | **50ms** | **0건** |
| **100초 연속 (목표 15,000 req/s)** | **12,134** (1,213,349건) | 71ms | 229ms | - | 20건 (0.00%) |

![k6 15,000 req/s 100초 연속 부하 테스트 결과](k6-100s-result.png)

### 측정 한계와 트레이드오프

| 항목 | 트레이드오프 / 한계 | 대응 기준 |
| --- | --- | --- |
| **쿠폰 대상·상품 정합성** | L1(1초) + L2(1분) 만료가 겹치면 쿠폰 대상은 최대 ~61초, 상품 비활성화는 인스턴스 L1에서 최대 1초 지연 가능 | 상세 표시용에 한해 허용, 결제 검증은 DB 기준 유지, 재고는 `/stock` 분리 |
| **로컬 단일 머신 한계** | 상품 상세(3 vCPU·단건 핫키), 웜업(arm64 2 vCPU·200 RPS) 모두 로컬 측정 | 절대 운영 수치가 아닌 계층별 개선 추이로 해석, 운영(`x86_64` t3.small) 배포 전 재측정 필요 |
| **웜업 경로 차이 및 운영 체크** | Grafana 사전 측정은 인증 API 포함 14종, 기본 웜업은 공개 GET 7종 | `APP_WARMUP_ENABLED=true` 전 로드밸런서 readiness/liveness 헬스체크 분리 및 웜업 로그 비용 점검 |

결국 성능 최적화는 "빠른 옵션 하나"를 고르는 일이 아니었습니다. 200 req/s에서는 MySQL 풀스캔, 1,000 req/s에서는 DB 커넥션, 5,000 req/s에서는 Redis 왕복과 Security 메트릭, 8,000 req/s에서는 `UUID.randomUUID()` 락과 동기 로깅, 배포 직후에는 JVM 콜드 스타트처럼 **한 계층의 병목을 지울 때마다 다음 계층의 병목이 숫자로 드러났고**, 각 계층의 트레이드오프를 측정으로 검증하며 쌓아 올린 과정이었습니다.

---

## 참고 자료

- **관련 구현 PR**: 상품 상세 재고 분리 및 캐시(#710, #720), 쿠폰 대상 인덱스·2계층 캐시(#743), 필터·로깅·JVM 최적화(#745), 자체 HTTP 웜업 및 레디니스 게이트(#742)
- **주요 소스 경로**: `CaffeineProductCouponIdCache.java`, `CaffeineProductDetailCache.java`, `RequestMdcFilter.java`, `AppWarmupRunner.java`
- 카카오페이 기술블로그, 「배포 직후 발생하는 응답 지연을 해결하기 위한 여정 (feat. JVM 웜업)」: https://tech.kakaopay.com/post/jvm-warm-up/
- 우아한형제들 기술블로그, 「실험과 기능플래그를 위한 실험플랫폼 구축하기 (Warm-up 적용 사례)」: https://techblog.woowahan.com/9935/
- 올리브영 테크블로그, 「커스텀 어노테이션과 리플렉션으로 구현한 Spring Boot 웜업 로직 최적화」: https://oliveyoung.tech/2024-10-30/application_warmup_algorithm/
- OpenJDK JEP 483 / JEP 515 (AOT Cache): https://openjdk.org/jeps/483 , https://openjdk.org/jeps/515
