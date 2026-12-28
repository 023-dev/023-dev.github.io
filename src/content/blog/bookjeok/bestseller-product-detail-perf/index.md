---
visible: false
title: "베스트셀러 상품 상세 조회 482 TPS에서 14,826 TPS까지: DB·캐시·필터·JVM 단계별 병목 제거기"
heroImage: "./thumbnail.png"
date: 2026-12-28 01:00:00
tags:
  - 북적북적
  - 성능최적화
  - 캐시
  - Caffeine
  - Redis
  - MySQL
  - JVM
series: "북적북적 개발기"
---

## 1. 문제 상황: 베스트셀러 1권에 트래픽이 몰리면 어디부터 무너질까?

이커머스에서 트래픽은 모든 상품에 고르게 분산되지 않습니다.
신간이나 베스트셀러 1위에 노출된 상품 상세 페이지(`GET /api/v1/products/{productId}`) 하나에 요청이 집중되는 **핫키(Hot Key) 패턴**이 흔하게 나타납니다.

북적북적에서도 상품 100만 건이 들어 있는 로컬 단일 머신 환경(앱 컨테이너 3 vCPU 제한)에서 **인기 1위 상품 하나에 k6 부하를 집중**시키며 단계별로 어디가 먼저 무너지는지 확인해 보았습니다.

처음부터 "캐시와 JVM 옵션을 한 번에 다 넣자"고 접근하지 않았습니다.
한 계층의 병목을 걷어내고 부하를 한 단계 더 올리면, **그전에는 보이지 않던 다음 계층의 병목이 그대로 드러나기 때문**입니다.

결론부터 말씀드리면 **DB 인덱스 → L2 Redis 캐시 → L1 Caffeine 로컬 캐시 → 재고 응답 분리 → Security 필터 메트릭 → 서블릿 필터·비동기 로깅 → Java 25 Compact Object Headers** 순으로 병목을 하나씩 제거한 끝에, 같은 3 vCPU 환경에서 **20초 피크 14,826 TPS(실패 0건)**, **100초 연속 12,134 TPS(총 1,213,349건 성공)**까지 끌어올릴 수 있었습니다.

![베스트셀러 상품 상세 조회: 계층별 병목 제거 추이](bottleneck-progression.png)

---

## 2. 1단계 병목(DB · Redis): 쿠폰 대상 풀스캔과 17만 번의 SELECT (PR #743)

가장 먼저 터진 곳은 상품 상세 조회 안에서 함께 불러오던 **적용 가능한 쿠폰 대상 조회**였습니다.

### [ 1) Flyway V93 복합 인덱스로 풀스캔 제거 ]

상품 상세 요청이 들어올 때마다 `coupon_target` 테이블에서 `target_type`, `target_id`, `deleted_at` 조건으로 조회가 발생했는데, 이 조건에 맞는 복합 인덱스가 없어 매 요청마다 테이블 풀스캔이 일어나고 있었습니다.

먼저 Flyway V93 마이그레이션으로 조회 조건 순서에 맞춘 복합 인덱스를 추가했습니다. (`src/main/resources/db/migration/V93__add_coupon_target_lookup_index.sql`)

```sql
ALTER TABLE coupon_target
    ADD INDEX idx_coupon_target_type_id_deleted (target_type, target_id, deleted_at);
```

인덱스 하나만 추가해도 초당 200건 부하에서 스캔하는 행이 **1,000행에서 1행**으로 줄었고, p95 응답 시간은 **831ms에서 19ms로 98% 감소**했습니다.

### [ 2) L2 Redis 1분 캐시 + 장애·손상 폴백 ]

하지만 부하를 초당 1,000건으로 올리자 곧바로 DB 커넥션과 쿼리 수가 벽에 부딪혔습니다.
상품 상세 1건마다 `coupon_target` 2회와 `product_category` 1회 조회가 반복되면서, 초당 1,000건 부하에서 처리량이 **482 req/s**에 머물고 p95가 **1,857ms**, 실패 요청이 **39,460건**까지 치솟았습니다.

그래서 `RedisProductCouponTargetCache`로 상품·카테고리 쿠폰 대상 조회 결과를 **Redis에 1분 동안 캐싱**했습니다.
이때 Redis 장애가 발생하거나 캐시 값이 손상되거나 목록 안에 `null` 원소가 섞여 있더라도 예외를 던지지 않고 DB 조회로 폴백하도록 방어 로직과 테스트를 함께 넣었습니다.

결과는 즉각적이었습니다.
- DB SELECT: **175,327회 → 14회**
- 처리량: **482 req/s → 1,000 req/s**
- p95: **1,857ms → 33ms**
- 실패: **39,460건 → 0건**

### [ 3) L1 Caffeine 1초 로컬 캐시 (single-flight) ]

부하를 초당 5,000건으로 올리니 이번에는 **매 요청마다 발생하는 Redis 네트워크 왕복과 활성 쿠폰 검증 조회**가 CPU를 잡아먹기 시작했습니다.

인스턴스 내부 메모리에 최종 활성 쿠폰 ID 목록을 **1초(최대 10,000건)**만 올려두는 `CaffeineProductCouponIdCache`를 앞단에 붙였습니다.
`Cache.get(key, loader)`를 사용하면 같은 인스턴스 안에서 1초 만료 시점에 동시에 들어온 미스 요청을 **1회 조회로 합치는(single-flight)** 효과까지 자연스럽게 얻을 수 있습니다. (`src/main/java/com/book/core/coupon/infrastructure/cache/CaffeineProductCouponIdCache.java`)

```java
@Component
class CaffeineProductCouponIdCache implements ProductCouponIdCache {
    private static final String CACHE_NAME = "product_coupon_ids";
    private static final Duration TTL = Duration.ofSeconds(1);
    private static final long MAX_PRODUCTS = 10_000L;

    private final Cache<Long, List<Long>> couponIds = Caffeine.newBuilder()
        .maximumSize(MAX_PRODUCTS)
        .expireAfterWrite(TTL)
        .recordStats()
        .build();

    CaffeineProductCouponIdCache(final MeterRegistry meterRegistry) {
        CaffeineCacheMetrics.monitor(meterRegistry, couponIds, CACHE_NAME);
    }

    @Override
    public List<Long> getCouponIds(final Long productId, final Supplier<List<Long>> loader) {
        // 같은 상품의 동시 캐시 미스는 원본을 한 번만 조회합니다.
        return couponIds.get(productId, (final Long key) -> loader.get());
    }
}
```

이 변경만으로 초당 5,000건 부하에서 처리량이 **1,377 → 3,969 req/s(2.9배)**로 뛰었고, 요청당 CPU 시간은 **1,511 → 517µs/req(66% 감소)**까지 줄었습니다.

---

## 3. 2단계 병목(응답 구조 · L1 캐시): 재고 분리와 상품 상세 2계층 캐시 (PR #745)

쿠폰 병목을 치우고 나니, 이제 상품 상세 자체의 구조가 보이기 시작했습니다.

### [ 1) 변동 주기가 다른 재고(`stockQuantity`) 분리 ]

상품 제목·설명·저자 같은 상세 정보는 하루에도 거의 바뀌지 않지만, **재고 수량은 주문이 들어올 때마다 실시간으로 바뀝니다.**
이 둘을 한 응답(`GET /api/v1/products/{productId}`)에 묶어 두면, 정적인 상품 정보까지 재고의 짧은 수명에 끌려다니게 됩니다.

그래서 `GET /api/v1/products/{productId}`에서 `stockQuantity` 필드를 제거하고 기존 `/stock` API로 분리했습니다.
중복으로 남아 있던 레거시 `GET /api/v2/products/{productId}` 엔드포인트도 함께 정리했습니다.
(프론트엔드에서도 재고를 별도 API로 조회하도록 FE PR #216을 먼저 머지해 배포 순서를 맞췄습니다.)

### [ 2) 상품 상세 L1 Caffeine 1초 캐시 추가 ]

기존 상품 상세는 이미 Redis(24시간, SWR + 부재 캐싱)를 쓰고 있었습니다.
하지만 핫키 하나에 초당 5,000건 이상이 몰리면 **Redis 직렬화·역직렬화와 루프백 네트워크 왕복 자체**가 3 vCPU의 상당 부분을 차지합니다.

쿠폰 ID 캐시와 마찬가지로, 기존 `RedisProductDetailCache` 앞단에 1초 TTL·최대 10,000건 `CaffeineProductDetailCache`를 `@Primary`로 감쌌습니다. (`src/main/java/com/book/core/product/infrastructure/cache/CaffeineProductDetailCache.java`)

```java
@Component
@Primary
class CaffeineProductDetailCache implements ProductDetailCache {
    private static final String CACHE_NAME = "product_detail";
    private static final Duration TTL = Duration.ofSeconds(1);
    private static final long MAX_PRODUCTS = 10_000L;

    private final RedisProductDetailCache redisCache;
    private final Cache<Long, Optional<ProductDetail>> details = Caffeine.newBuilder()
        .maximumSize(MAX_PRODUCTS)
        .expireAfterWrite(TTL)
        .recordStats()
        .build();

    CaffeineProductDetailCache(final RedisProductDetailCache redisCache, final MeterRegistry meterRegistry) {
        this.redisCache = redisCache;
        CaffeineCacheMetrics.monitor(meterRegistry, details, CACHE_NAME);
    }

    @Override
    public Optional<ProductDetail> getDetail(final Long productId, final Supplier<Optional<ProductDetail>> loader) {
        // 무효화는 Redis만 지웁니다. 각 서버는 바뀐 상품을 최대 1초 늦게 반영합니다.
        return details.get(productId, (final Long key) -> redisCache.getDetail(key, loader));
    }
}
```

여기에 두 Caffeine 캐시(`product_detail`, `product_coupon_ids`) 모두 Micrometer `CaffeineCacheMetrics`를 붙여 적중률과 축출 수를 프로메테우스로 관측할 수 있게 했습니다.
상품 상세 L1 캐시 추가로 초당 5,000건 기준 p95는 **97ms → 84ms(13% 감소)**, 요청당 CPU는 **356 → 241µs/req(32% 감소)**까지 떨어졌습니다.

![최종 상품 상세 조회 파이프라인과 2계층 캐시 구조](layered-cache-architecture.png)

---

## 4. 3단계 병목(필터 · 로깅 · JVM): I/O를 없애고 나니 보인 CPU 오버헤드

솔직히 가장 재미있었던 구간은 여기였습니다.
DB와 Redis I/O를 사실상 0에 가깝게 줄이고 나니, **평소에는 절대 눈에 띄지 않던 프레임워크 내부 필터·로깅·JVM 객체 헤더 비용**이 CPU 프로파일의 맨 위로 올라왔습니다.

### [ 1) Spring Security 요청 필터 메트릭 비활성화 ]

Spring Security가 매 요청마다 내부 필터 체인 단위로 세밀하게 기록하던 관측 메트릭이 고부하에서 적지 않은 오버헤드를 만들고 있었습니다.
HTTP 전체 메트릭과 인증·인가 핵심 메트릭은 유지하되, 요청 필터 단위 메트릭만 비활성화하자 초당 5,000건에서 p95가 **273ms → 97ms(65% 감소)**, CPU가 **397 → 356µs/req(10% 감소)**로 줄었습니다.

### [ 2) `RequestMdcFilter`의 `UUID.randomUUID()` 락 경합 제거 ]

초당 8,000건 이상으로 부하를 올리자 의외의 범인이 잡혔습니다.
모든 요청마다 ID를 발급하던 `RequestMdcFilter`의 `UUID.randomUUID()`가 내부적으로 `SecureRandom`의 동기화 락 경합을 일으키고 있었습니다.

요청 추적용 ID는 암호학적 난수가 필요하지 않습니다.
`ThreadLocalRandom.current().nextLong()` 두 개를 `HexFormat`으로 조합해 락 없는 128비트 16진수 ID를 만들도록 교체했고, 외부에서 넘어오는 `X-Request-Id` 헤더도 64자 길이 제한과 허용 문자(`a-z`, `A-Z`, `0-9`, `-`, `_`, `.`) 검증을 추가해 로그 인젝션까지 함께 막았습니다. (`src/main/java/com/book/common/filter/RequestMdcFilter.java`)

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

초당 수천~1만 건의 정상 요청을 매번 동기 `ConsoleAppender`로 `INFO` 출력하면 요청 스레드가 표준 출력 락에서 줄을 서게 됩니다.

- `RequestLoggingFilter`: 오류(`status >= 400`)와 지연(`>= 500ms`) 요청만 운영 `INFO`로 남기고, 빠른 정상 요청은 `DEBUG`로 내렸습니다.
- `logback-spring.xml`: `AsyncAppender`(큐 크기 `8192`)로 감싸 요청 스레드가 콘솔 쓰기를 기다리지 않게 했습니다.

필터와 로깅 최적화만으로 초당 8,000건 부하에서 p95가 **92ms → 25ms(73% 감소)**, CPU가 **299 → 239µs/req(20% 감소)**로 떨어졌습니다.

### [ 4) Java 25 Compact Object Headers (`-XX:+UseCompactObjectHeaders`) ]

마지막으로 `Dockerfile`의 Java 25 실행 옵션에 `-XX:+UseCompactObjectHeaders`를 추가했습니다. (`Dockerfile`)

```dockerfile
ENTRYPOINT ["java", "-Duser.timezone=Asia/Seoul", "-XX:+UseContainerSupport", "-XX:MaxRAMPercentage=75.0", "-XX:+UseCompactObjectHeaders", "-jar", "app.jar"]
```

객체 헤더 크기를 줄여 CPU 캐시 지역성과 메모리 효율을 높이는 옵션인데, ABBA 4회 교차 측정에서 **평균 CPU 20% 감소**, 초당 5,000건 기준 p95 **94ms → 72ms(23% 감소)** 효과를 확인했습니다.

---

## 5. 최종 부하 테스트 결과와 정합성 트레이드오프

모든 최적화를 합친 뒤 로컬 3 vCPU 환경에서 목표 부하를 8,000 → 15,000 req/s까지 단계적으로 올려 보았습니다.

### [ 20초 단기 피크 부하 테스트 ]

| 목표 부하 (20초) | 처리량 (TPS) | 평균 (avg) | 중앙값 (med) | p95 | p99 | 실패 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 8,000 req/s | 8,000 | 1ms | 208µs | 4ms | 30ms | 0건 |
| 10,000 req/s | 9,972 | 2ms | 212µs | 8ms | 49ms | 0건 |
| 12,000 req/s | 11,980 | 2ms | 236µs | 13ms | 36ms | 0건 |
| **15,000 req/s** | **14,826** | **5ms** | **482µs** | **21ms** | **50ms** | **0건** |

### [ 15,000 req/s · 100초 연속 부하 테스트 (총 1,213,349건 성공) ]

단기 피크가 아니라 100초 동안 연속으로 15,000 req/s를 밀어 넣었을 때도 **총 1,213,349건 성공(평균 12,134 TPS)**, 평균 71ms, p95 229ms, 실패 20건(0.00%, 2초 타임아웃)으로 버텨냈습니다.

![k6 15,000 req/s 100초 연속 부하 테스트 결과](k6-100s-result.png)

### [ 반드시 함께 기록해야 할 한계와 트레이드오프 ]

숫자가 크다고 해서 공짜로 얻은 성능은 아닙니다. 이번 구조가 안고 있는 트레이드오프와 측정 한계도 명확히 정리해 두었습니다.

| 항목 | 트레이드오프 / 한계 | 대응 기준 |
| --- | --- | --- |
| **쿠폰 대상 정합성** | L1(1초) + L2(1분) 만료가 겹치면 쿠폰 대상 변경이 최대 약 61초 지연 반영 | 상품 상세 조회의 표시용 목록에 한해 허용, 결제 시점 검증은 DB 기준 유지 |
| **상품 비활성화 반영** | 무효화는 Redis만 삭제하므로 각 인스턴스 L1 캐시에 최대 1초 지연 가능 | 1초 이내 자연 만료 허용, 재고는 `/stock` API로 별도 분리 |
| **측정 범위 한계** | 로컬 단일 머신(3 vCPU)·핫키 1건 집중·상세 API 단건 기준 | 절대 운영 TPS가 아닌 단계별 병목 개선 추이로 해석 (`/stock`·`/coupon-price` 통합 부하는 별도 범위) |
| **배포 순서 의존성** | `GET /api/v1/products/{productId}`에서 `stockQuantity` 제거 | 재고를 별도 조회하는 FE PR #216을 먼저 배포한 뒤 백엔드 반영 |

---

## 6. 마무리: 병목은 한 번에 사라지지 않고 다음 계층으로 이동한다

돌이켜보면 이번 베스트셀러 부하 테스트에서 가장 인상 깊었던 장면은 **병목이 사라질 때마다 완전히 다른 얼굴의 병목이 나타나는 과정**이었습니다.

- 200 req/s에서는 **MySQL 테이블 풀스캔**이 범인이었고,
- 1,000 req/s에서는 **반복적인 DB SELECT와 커넥션**이 범인이었고,
- 5,000 req/s에서는 **Redis 네트워크 왕복과 Security 필터 메트릭**이 범인이었고,
- 8,000 req/s 이상에서는 **`UUID.randomUUID()`의 `SecureRandom` 락과 동기 `INFO` 콘솔 로깅**이 범인이었습니다.

만약 처음부터 감으로 "로그를 비동기로 바꾸고 Java 25 Compact Object Headers부터 켜자"고 했다면, DB 풀스캔에 가려져 1%의 효과도 체감하지 못했을 것입니다.
**가장 큰 병목 하나를 측정으로 찾아 제거하고, 그다음 부하에서 새로 드러난 병목을 다시 숫자로 확인하는 반복**이 결국 482 TPS에서 14,826 TPS까지 가는 가장 확실한 길이었습니다.
