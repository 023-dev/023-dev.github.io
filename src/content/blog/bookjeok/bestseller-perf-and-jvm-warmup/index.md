---
visible: true
title: "베스트셀러 상품 상세 482 TPS에서 14,826 TPS까지: 캐시·필터·JVM 웜업 통합 최적화기"
description: "베스트셀러 1권 핫키 부하에서 DB 인덱스·2계층 캐시·필터·비동기 로깅·Java 25 옵션으로 처리량을 14,826 TPS까지 끌어올리고, 배포 직후 콜드 스타트 지연(p95 2,556ms)을 자체 HTTP 웜업과 레디니스 게이트로 26.6ms까지 줄인 기록입니다."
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

베스트셀러 상품 상세 조회(`GET /api/v1/products/{productId}`) 하나에 부하가 집중되는 핫키 환경에서 DB 인덱스·2계층 캐시·서블릿 필터·JVM 옵션을 단계적으로 최적화해 **482 TPS에서 20초 피크 14,826 TPS(100초 연속 12,134 TPS)**까지 끌어올렸습니다. 이어 배포 직후 첫 10초의 p95가 **2,556ms**까지 치솟는 JVM 콜드 스타트 문제를 자체 HTTP 웜업과 레디니스 게이트로 **26.6ms(-99%)**까지 해소한 전 과정을 정리합니다.

| 단계 | 핵심 병목 | 적용 전략 | 대표 실측 변화 | 관련 PR (머지일) |
| --- | --- | --- | --- | --- |
| 1. DB · 쿠폰 캐시 | `coupon_target` 풀스캔, 17만 회 SELECT | Flyway V93 복합 인덱스 → L2 Redis(1분) → L1 Caffeine(1초) | 1,000 RPS: **482 → 1,000 req/s** (DB 175,327 → 14회), 5,000 RPS: **1,377 → 3,969 req/s** | #743 (2026-12-27) |
| 2. 응답 분리 · L1 캐시 | 실시간 재고가 정적 상품 상세 수명을 제약 | `stockQuantity` `/stock` 분리, 상품 상세 L1 Caffeine(1초) 추가 | 5,000 RPS: p95 **97ms → 84ms**, CPU **356 → 241µs/req(-32%)** | #710, #720, #745 (2026-12-15~12-27) |
| 3. 필터 · 로깅 · JVM | Security 메트릭, `UUID.randomUUID()` 락, 동기 로깅 | 메트릭 축소, `ThreadLocalRandom`, `AsyncAppender`, Compact Object Headers | 8,000 RPS p95 **92ms → 25ms**, 최종 20초 피크 **14,826 TPS**(실패 0건) | #745 (2026-12-27) |
| 4. 배포 직후 콜드 스타트 | 기동 직후 0~10초 p95 2,556ms, 누락 160건 | `ApplicationRunner` 자체 HTTP 웜업 + 기본 레디니스 게이트(`503 → 200`) + AOT Cache 병행 | 0~10초 p95 **2,556ms → 26.6ms(-99%)**, 누락 0건, 안정화 **22.6초 → 18.5초(-18%)** | #742 (2026-12-27) |

---

## 1. 문제 상황: 핫키 트래픽과 배포 직후 콜드 스타트

이커머스 트래픽은 모든 상품에 고르게 퍼지지 않습니다. 신간이나 베스트셀러 1위 상품 상세 페이지(`GET /api/v1/products/{productId}`) 하나에 요청이 몰리는 **핫키(Hot Key) 패턴**이 자주 발생합니다.

상품 100만 건이 적재된 로컬 단일 머신 환경(앱 컨테이너 3 vCPU 제한)에서 인기 1위 상품 하나에 k6 부하를 집중시키며 어느 계층부터 무너지는지 측정했습니다. 처음부터 캐시와 JVM 옵션을 한꺼번에 넣지 않고, **가장 큰 병목 하나를 제거한 뒤 부하를 올려 다음 병목을 드러내는 방식**으로 진행했습니다.

또한 정상 구간 처리량을 끌어올린 뒤에도 **배포 직후 몇 초 동안만 p95가 수 초로 튀는 콜드 스타트 문제**가 남아 있었기 때문에, 정상 구간 최적화와 기동 직후 예열을 한 흐름으로 함께 풀었습니다.

![베스트셀러 상품 상세 조회: 계층별 병목 제거 추이](bottleneck-progression.png)

---

## 2. 1단계 병목(DB · Redis): 쿠폰 대상 풀스캔과 17만 번의 SELECT (PR #743)

가장 먼저 무너진 지점은 상품 상세 조회 안에서 함께 불러오던 **적용 가능한 쿠폰 대상 조회**였습니다.

### [ 1) Flyway V93 복합 인덱스로 풀스캔 제거 ]

상품 상세 요청마다 `coupon_target` 테이블을 `target_type`, `target_id`, `deleted_at` 조건으로 조회했지만, 맞는 복합 인덱스가 없어 매 요청 테이블 풀스캔이 발생했습니다. (`src/main/resources/db/migration/V93__add_coupon_target_lookup_index.sql`)

```sql
ALTER TABLE coupon_target
    ADD INDEX idx_coupon_target_type_id_deleted (target_type, target_id, deleted_at);
```

복합 인덱스 하나로 초당 200건 부하에서 스캔 행이 **1,000행에서 1행**으로 줄었고, p95 응답 시간은 **831ms에서 19ms(-98%)**로 떨어졌습니다.

### [ 2) L2 Redis 1분 캐시와 장애·손상 폴백 ]

부하를 초당 1,000건으로 올리자 곧바로 DB 커넥션이 한계에 닿았습니다. 요청 1건마다 `coupon_target` 2회·`product_category` 1회 조회가 반복되면서 처리량이 **482 req/s**에 머물고 p95 **1,857ms**, 실패 **39,460건**이 발생했습니다.

`RedisProductCouponTargetCache`로 상품·카테고리 쿠폰 대상 목록을 **Redis에 1분간 캐싱**하고, Redis 장애나 캐시 손상·`null` 원소 혼입 시 예외 대신 DB로 폴백하도록 방어 로직을 추가했습니다.

- DB SELECT: **175,327회 → 14회**
- 처리량: **482 req/s → 1,000 req/s**
- p95: **1,857ms → 33ms**, 실패: **39,460건 → 0건**

### [ 3) L1 Caffeine 1초 로컬 캐시 (Single-Flight) ]

부하를 초당 5,000건으로 올리니 이번에는 매 요청의 **Redis 네트워크 왕복과 활성 쿠폰 검증 조회**가 CPU를 점유했습니다. 인스턴스 메모리에 최종 활성 쿠폰 ID 목록을 **1초(최대 10,000건)** 보관하는 `CaffeineProductCouponIdCache`를 앞단에 붙였습니다. (`src/main/java/com/book/core/coupon/infrastructure/cache/CaffeineProductCouponIdCache.java`)

```java
@Override
public List<Long> getCouponIds(final Long productId, final Supplier<List<Long>> loader) {
    // 같은 상품의 동시 캐시 미스는 원본을 한 번만 조회합니다.
    return couponIds.get(productId, (final Long key) -> loader.get());
}
```

`Cache.get(key, loader)`의 내장 Single-Flight 덕분에 만료 순간의 중복 조회도 자연스럽게 합쳐졌습니다. 초당 5,000건 부하에서 처리량은 **1,377 → 3,969 req/s(2.9배)**로 뛰고, 요청당 CPU 시간은 **1,511 → 517µs/req(-66%)**로 줄었습니다.

---

## 3. 2단계 병목(응답 구조 · L1 캐시): 재고 분리와 상품 상세 2계층 캐시 (PR #710, #720, #745)

### [ 1) 변동 주기가 다른 재고(`stockQuantity`) 분리 ]

상품 제목·설명·저자는 거의 변하지 않지만, **재고 수량은 주문마다 실시간으로 변합니다.** 둘이 같은 응답에 묶여 있으면 정적인 상품 상세까지 재고의 짧은 수명에 끌려다닙니다.

프론트엔드에서 재고를 별도 API로 읽도록 FE PR #216을 먼저 배포한 뒤, `GET /api/v1/products/{productId}`에서 `stockQuantity`를 제거하고 `/stock` API로 분리했습니다(레거시 `/api/v2/products/{productId}` 정리 포함).

### [ 2) 상품 상세 L1 Caffeine 1초 캐시 추가 ]

상품 상세는 이미 Redis(24시간, SWR + 없는 상품 캐싱, PR #720)를 쓰고 있었지만, 초당 5,000건 이상 핫키가 몰리면 **Redis 직렬화·역직렬화와 루프백 왕복 자체**가 3 vCPU의 큰 비중을 차지합니다.

기존 `RedisProductDetailCache` 앞단에 1초 TTL·최대 10,000건 `CaffeineProductDetailCache`를 `@Primary`로 감싸고(`src/main/java/com/book/core/product/infrastructure/cache/CaffeineProductDetailCache.java`), 두 Caffeine 캐시 모두 Micrometer `CaffeineCacheMetrics`로 적중률과 축출 수를 관측할 수 있게 했습니다. 초당 5,000건 기준 p95는 **97ms → 84ms(-13%)**, 요청당 CPU는 **356 → 241µs/req(-32%)**까지 줄었습니다.

![최종 상품 상세 조회 파이프라인과 2계층 캐시 구조](layered-cache-architecture.png)

---

## 4. 3단계 병목(필터 · 로깅 · JVM): I/O를 걷어내니 드러난 CPU 오버헤드 (PR #745)

DB와 Redis I/O를 거의 없애고 나니, 평소에는 가려져 있던 **프레임워크 필터·로깅·JVM 객체 헤더 비용**이 프로파일 최상단으로 올라왔습니다.

### [ 1) Spring Security 요청 필터 메트릭 비활성화 ]

HTTP 전체 메트릭과 인증·인가 핵심 메트릭은 유지하되, 매 요청 필터 체인 단위로 기록하던 세부 관측 메트릭만 껐습니다. 초당 5,000건에서 p95가 **273ms → 97ms(-65%)**, CPU가 **397 → 356µs/req(-10%)**로 감소했습니다.

### [ 2) `RequestMdcFilter`의 `UUID.randomUUID()` 락 경합 제거 ]

초당 8,000건 이상에서는 모든 요청마다 ID를 발급하던 `UUID.randomUUID()`가 내부 `SecureRandom` 동기화 락 경합을 일으켰습니다. 요청 추적 ID는 암호학적 난수가 필요 없으므로 `ThreadLocalRandom.current().nextLong()` 2개를 `HexFormat`으로 조합해 락 없는 128비트 ID를 만들도록 교체했고, 외부 `X-Request-Id` 헤더는 64자·허용 문자 검증을 추가해 로그 인젝션도 차단했습니다. (`src/main/java/com/book/common/filter/RequestMdcFilter.java`)

```java
private static String resolveRequestId(final HttpServletRequest request) {
    final String header = request.getHeader(REQUEST_ID_HEADER);
    if (isValidRequestId(header)) {
        return header;
    }
    final ThreadLocalRandom random = ThreadLocalRandom.current();
    return HEX_FORMAT.toHexDigits(random.nextLong()) + HEX_FORMAT.toHexDigits(random.nextLong());
}
```

### [ 3) `RequestLoggingFilter` 레벨 분리와 `AsyncAppender` ]

초당 1만 건의 정상 요청을 동기 `ConsoleAppender`로 `INFO` 출력하면 요청 스레드가 표준 출력 락에서 대기합니다. 오류(`status >= 400`)와 지연(`>= 500ms`)만 `INFO`로 남기고 빠른 정상 요청은 `DEBUG`로 내린 뒤, `logback-spring.xml`에 `AsyncAppender`(큐 크기 `8192`)를 적용했습니다. 필터·로깅 최적화만으로 초당 8,000건에서 p95가 **92ms → 25ms(-73%)**, CPU가 **299 → 239µs/req(-20%)**로 줄었습니다.

### [ 4) Java 25 Compact Object Headers (`-XX:+UseCompactObjectHeaders`) ]

`Dockerfile` 실행 옵션에 `-XX:+UseCompactObjectHeaders`를 추가해 객체 헤더 크기를 줄였습니다. ABBA 4회 교차 측정에서 **평균 CPU 20% 감소**, 초당 5,000건 기준 p95 **94ms → 72ms(-23%)** 효과를 확인했습니다.

---

## 5. 마지막 빈틈: 배포 직후 10초 p95 2,556ms와 JVM 자체 HTTP 웜업 (PR #742)

정상 구간 처리량을 아무리 올려도, 새 컨테이너가 뜨자마자 트래픽을 받으면 **지연 클래스 로딩·JIT 미컴파일·프레임워크 첫 초기화**가 요청 스레드에 몰립니다.

로컬 Docker 환경(arm64, 앱 컨테이너 2코어·2GB)에서 컨테이너가 Ready가 되자마자 조회 API 14종에 초당 200건 부하를 보내자, 안정 구간(40~100초) p95는 **9.3ms**인데 **처음 10초 p95는 2,556ms**, **처음 1초 p95는 3,072ms**, 200ms 초과·누락 비율은 **19.5%(누락 160건)**까지 치솟았습니다.

### [ 1) 1차 가설 검증: Java 25 AOT Cache 단독은 초반 지연을 못 줄였다 ]

개발 서버 로그 50,395건 호출 비율을 참고해 조회 API 14종으로 AOT Cache(JEP 483/515)를 학습시킨 뒤 10쌍(각 100초, 200 RPS) 교차 측정했습니다.

![AOT Cache 단독 비교 Grafana 대시보드 (10쌍 중앙값)](grafana-aot-only.png)

| 지표 (10쌍 중앙값) | 캐시 없음 | AOT Cache 단독 | 캐시가 빠른 쌍 |
| --- | ---: | ---: | ---: |
| **앱 시작 시간 (Ready)** | 13.5초 | **8.9초** (-34%) | **10 / 10** |
| **0~40초 p95 (주 지표)** | 1,669ms | 2,064ms (+22%) | **0 / 10** |
| **0~40초 200ms 초과·누락** | 20.3% | 27.7% | **0 / 10** |
| **40~100초 p95** | 9.3ms | 8.9ms | 5 / 10 |

AOT Cache는 **앱 시작 시간(13.5초 → 8.9초)**은 10쌍 모두 확실히 줄였지만, 정작 해결하려는 **Ready 직후 초반 지연은 10쌍 모두 오히려 길어졌습니다.** GC pause는 캐시가 있는 쪽이 더 짧았고(333ms vs 516ms), 제한된 2코어에서 부하 초반 JIT 컴파일과 요청 처리가 CPU를 나눠 썼을 가능성은 있으나 단정하지 않고 AOT Cache 단독 도입을 보류했습니다.

### [ 2) 접근 전환: 자체 HTTP 웜업 + Spring Boot 기본 레디니스 게이트 ]

메서드를 리플렉션으로 직접 부르면 Tomcat·서블릿 필터·`DispatcherServlet`·Jackson 경로가 예열되지 않습니다. 그래서 `ApplicationRunner`(`@Order(Ordered.LOWEST_PRECEDENCE)`) 안에서 `127.0.0.1`로 **자체 HTTP GET 요청(기본 2,000건, 동시성 10, 공개 GET 7종)**을 병렬 전송하는 `AppWarmupRunner`를 구현했습니다. (`src/main/java/com/book/common/config/warmup/AppWarmupRunner.java`)

Spring Boot는 모든 `ApplicationRunner`가 끝나야 `ReadinessState.ACCEPTING_TRAFFIC`을 발행하므로, 별도 커스텀 지표 없이도 **웜업 중 `/actuator/health`와 `/actuator/health/readiness`가 자동으로 `503 OUT_OF_SERVICE`를 반환**합니다.

![기동 직후 자체 HTTP 웜업과 레디니스 게이트 동작 흐름](warmup-readiness-flow.png)

안전장치도 함께 넣었습니다.
- **기본값 꺼짐(`APP_WARMUP_ENABLED=false`)** 및 상대 경로(`/` 시작, `//` 거부) 검증으로 SSRF 차단
- **이중 시간 상한**: 요청 타임아웃 2초, 전체 상한 15초(`invokeAll`), 종료 시 `shutdownNow()` 정리
- **실패 격리 & 메모리 절약**: 404/500·타임아웃이 나도 기동을 중단하지 않고, 응답 본문은 `OutputStream.nullOutputStream()`으로 즉시 비움
- **통합 테스트 검증**: `AppWarmupIntegrationTest`에서 실제 웜업 중 `503` → 완료 후 `200` 전환 확인 (`./gradlew check` 단위 1,586건·통합 261건 통과)

### [ 3) 웜업 + AOT Cache 병행 결과: 초반 p95 99% 감소, 안정화 18% 단축 ]

![JVM 자체 HTTP 웜업 · AOT Cache 교차 측정 요약 (10회 중앙값)](warmup-benchmark.png)

![앱 웜업 + AOT Cache 비교 Grafana 대시보드 (10회 중앙값)](grafana-app-warmup-aot.png)

| 지표 (10회 중앙값, 200 RPS) | 웜업 없음 | 앱 웜업 단독 | AOT Cache + 앱 웜업 |
| --- | ---: | ---: | ---: |
| **0~10초 p95 (주 지표)** | 2,556ms | **26.6ms (-99%)** | **33.0ms (-99%)** |
| **200ms 초과·누락 비율** | 19.5% (160건) | **0.0% (0건)** | **0.0% (0건)** |
| **앱 시작 시간 (Ready)** | 13.5초 | 13.2초 | **8.7초 (-35%)** |
| **컨테이너 시작 → 응답 안정** | 22.6초 | 22.1초 | **18.5초 (-18%)** |

초반 지연은 앱 웜업이 확실하게 해결했고, **AOT Cache는 앱 웜업 때문에 늘어난 준비 시간을 앞단에서 4.5초 이상 회수해 주는 보완 카드**로 조합할 때 비로소 효과가 났습니다.

---

## 6. 최종 부하 테스트 결과와 트레이드오프·측정 한계

### [ 상품 상세 최종 부하 테스트 (로컬 3 vCPU, 핫키 1건) ]

| 시나리오 | 처리량 (TPS) | 평균 (avg) | p95 | p99 | 실패 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 20초 피크 (목표 8,000 req/s) | 8,000 | 1ms | 4ms | 30ms | 0건 |
| 20초 피크 (목표 12,000 req/s) | 11,980 | 2ms | 13ms | 36ms | 0건 |
| **20초 피크 (목표 15,000 req/s)** | **14,826** | **5ms** | **21ms** | **50ms** | **0건** |
| **100초 연속 (목표 15,000 req/s)** | **12,134** (1,213,349건) | 71ms | 229ms | - | 20건 (0.00%) |

![k6 15,000 req/s 100초 연속 부하 테스트 결과](k6-100s-result.png)

### [ 측정 한계와 트레이드오프 ]

| 항목 | 트레이드오프 / 한계 | 대응 기준 |
| --- | --- | --- |
| **쿠폰 대상·상품 정합성** | L1(1초) + L2(1분) 만료가 겹치면 쿠폰 대상은 최대 ~61초, 상품 비활성화는 인스턴스 L1에서 최대 1초 지연 가능 | 상세 표시용에 한해 허용, 결제 검증은 DB 기준 유지, 재고는 `/stock` 분리 |
| **로컬 단일 머신 한계** | 상품 상세(3 vCPU·단건 핫키), 웜업(arm64 2 vCPU·200 RPS) 모두 로컬 측정 | 절대 운영 수치가 아닌 계층별 개선 추이로 해석, 운영(`x86_64` t3.small) 배포 전 재측정 필요 |
| **웜업 경로 차이 및 운영 체크** | Grafana 사전 측정은 인증 API 포함 14종, PR #742 기본값은 공개 GET 7종 | `APP_WARMUP_ENABLED=true` 전 로드밸런서 readiness/liveness 헬스체크 분리 및 웜업 로그 비용 점검 |

결국 성능 최적화는 "빠른 옵션 하나"를 고르는 일이 아니었습니다. 200 req/s에서는 MySQL 풀스캔, 1,000 req/s에서는 DB 커넥션, 5,000 req/s에서는 Redis 왕복과 Security 메트릭, 8,000 req/s에서는 `UUID.randomUUID()` 락과 동기 로깅, 배포 직후에는 JVM 콜드 스타트처럼 **한 계층의 병목을 지울 때마다 다음 계층의 병목이 숫자로 드러났고**, 각 계층의 트레이드오프를 측정으로 검증하며 쌓아 올린 과정이었습니다.

---

## 참고 링크

- 카카오페이 기술블로그, 「배포 직후 발생하는 응답 지연을 해결하기 위한 여정 (feat. JVM 웜업)」: https://tech.kakaopay.com/post/jvm-warm-up/
- 우아한형제들 기술블로그, 「실험과 기능플래그를 위한 실험플랫폼 구축하기 (Warm-up 적용 사례)」: https://techblog.woowahan.com/9935/
- 올리브영 테크블로그, 「커스텀 어노테이션과 리플렉션으로 구현한 Spring Boot 웜업 로직 최적화」: https://oliveyoung.tech/2024-10-30/application_warmup_algorithm/
- OpenJDK JEP 483 / JEP 515 (AOT Cache): https://openjdk.org/jeps/483 , https://openjdk.org/jeps/515
