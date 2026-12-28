---
visible: true
title: "선착순 쿠폰 5,000장 초과 발급부터 비동기 전환까지: 정합성·캐시·대사 설계기"
description: "북적북적 선착순 쿠폰 시스템에서 초과 발급(5,000장 → 23,450장)을 비관적 락으로 막고, Redis 캐시·Single-Flight·SWR·매진 조기 차단·비동기 큐(Redis Streams/Kafka)·정기 대사까지 단계별로 개선한 기록입니다."
heroImage: "./overissue-chart.png"
date: 2026-11-12 14:13:20
tags:
  - 북적북적
  - 쿠폰
  - 동시성
  - Redis
  - Kafka
  - 캐시
series: "북적북적 개발기"
---

선착순 쿠폰 5,000장 부하 테스트에서 23,450장이 발급되던 동시성 결함을 바로잡고, 읽기 캐시 계층(Cache-Aside → Single-Flight → SWR → 매진 조기 차단)과 비동기 발급 파이프라인(Redis Streams → Kafka + DLT), 정기 재고 대사까지 단계적으로 구축한 기록입니다. 정합성 확보를 출발점으로 삼아, 각 단계에서 새로 드러난 병목을 수치로 확인하며 구조를 확장했습니다.

| 단계 | 핵심 문제 | 해결 전략 | 대표 실측 변화 | 관련 PR (머지일) |
| --- | --- | --- | --- | --- |
| 1. 정합성 확보 | 5,000장 쿠폰 23,450장 초과 발급 | `PESSIMISTIC_WRITE` 행 락, 관리 API 입력 경계 분리 | 발급 정합성 **5,000 / 5,000 일치** (단일 행 894.7 RPS 한계) | #503, #507 (2026-11-03) |
| 2. 읽기 병목 제거 | 거절 요청도 정책 DB 15,000회 조회 | Redis Cache-Aside → Single-Flight → SWR | 정책 DB 조회 **15,000 → 28회(-99.8%)**, SWR 적용 시 p99 **119.64ms → 6.12ms** | #511, #512, #516 (2026-11-05~11-09) |
| 3. 앞단 조기 차단 | 매진 이후 반복 조회 및 없는 ID 침투 | Redis `sold_out` + Caffeine 1초 캐시, 2초 Negative Cache + Rate Limit | 매진 시 DB **60회 → 2회**, 없는 ID 20명 동시 요청 **DB 1회** | #518/#525, #526/#537 (2026-11-09~11-10) |
| 4. 쓰기 비동기 분리 | API 응답이 DB 커밋과 락 대기에 묶임 | Redis Lua 원자 예약 + Redis Streams → Kafka + DLT 선별 재발행 | 로컬 5,000 RPS 전체 응답 p99 **9.50초 → 2.66초(-72%)** | #531, #563, #567 (2026-11-11~11-12) |
| 5. 정합성 감시 | Redis-MySQL 간 수량 어긋남 탐지 필요 | QueryDSL 단일 집계 + Redis `MGET` 60초 정기 대사 | DB 롤백 시 **재고 1장 부족·오매진 신호 정확 구분** | #527, #568 (2026-11-09~11-12) |

---

## 1. 출발점: 5,000장 쿠폰이 23,450장 발급되던 동시성 결함

선착순 쿠폰에서 가장 먼저 지켜야 할 약속은 단순합니다. 5,000장을 준비했다면 실제 발급도 5,000장을 넘기지 않아야 합니다.

초기 구현은 쿠폰 테이블에 `total_quantity`와 `issued_quantity`를 두고, 발급 시 기간과 매진 여부를 확인한 뒤 수량을 증가시키고 `owned_coupon` 행을 저장했습니다. 코드만 보면 초과 발급이 불가능해 보였지만, 로컬 동시 부하 테스트 결과는 완전히 달랐습니다.

- 한도 **100장** 쿠폰에서 `owned_coupon` 행이 **287개**까지 생성됐습니다.
- 한도 **5,000장** 부하 테스트에서는 `issued_quantity`가 **5,000**에 멈췄는데도, 실제 `owned_coupon` 행은 **23,450개**(4.7배)였습니다.

원인은 **Check-Then-Act와 Lost Update**였습니다. 여러 트랜잭션이 동시에 같은 `issued_quantity`를 읽고 각자 `owned_coupon`을 INSERT한 뒤, 서로의 `issued_quantity + 1` UPDATE를 덮어쓰면서 카운터와 실제 발급 이력이 완전히 어긋났습니다.

### [ 1) 비관적 락으로 정합성 기준선 확보 (PR #503) ]

일반 조회와 발급 경로를 분리해, 발급 전용 `findByIdForUpdate`에만 `PESSIMISTIC_WRITE`를 적용했습니다. 조건부 UPDATE나 낙관적 락(`@Version`)도 검토했지만, 당시 스키마 변경 없이 트랜잭션 경계 안에서 정합성을 가장 빠르게 회복하는 선택이 비관적 락이었습니다.

```java
@Lock(LockModeType.PESSIMISTIC_WRITE)
@Query("select c from Coupon c where c.id = :couponId and c.deletedAt is null")
Optional<Coupon> findByIdForUpdate(@Param("couponId") Long couponId);
```

![선착순 쿠폰 초과 발급 재현과 비관적 락 적용](./overissue-chart.png)

락 적용 뒤 같은 부하 조건(목표 5,000 RPS)으로 재실행하자 `issued_quantity`와 `owned_coupon`이 모두 **5,000 / 5,000**으로 정확히 일치했습니다. 다만 관측 처리량은 **894.7 RPS**에 머물렀고, 실제 완료 요청은 29,513회(누락 반복 120,489회), HTTP 실패율은 83.05%(상태 코드 미분류)였습니다.

비관적 락은 성능 개선이 아니라 **정합성의 기준선**을 세우는 작업이었습니다.

### [ 2) 관리용 쿠폰 생성 API의 입력 경계 분리 (PR #507) ]

발급 경로를 다듬으면서 쿠폰 생성 API도 `POST /admin-api/v1/coupons`로 분리했습니다. 돈과 수량이 걸린 도메인인 만큼 `CreateCouponRequest`(`src/main/java/com/book/core/coupon/api/request/CreateCouponRequest.java`)에서 금액을 `BigDecimal`로 받고 Jakarta Validation으로 음수·0 이하 값을 입구에서 차단했습니다.

특히 발급 수량(`issuedQuantity`)은 요청 필드로 받지 않고 서버가 `0`으로 초기화하도록 분리했습니다. 정책 값(운영자 입력)과 상태 값(시스템 관리)을 나누고, `CreateCouponUseCase`에서 DB 저장과 Redis 재고 초기화를 함께 묶었습니다.

---

## 2. 읽기 병목 제거: 정책 캐시에서 Single-Flight, SWR까지

선착순 쿠폰 트래픽은 발급 성공 요청보다 **발급 시작 전·매진 후 거절 요청**이 훨씬 많습니다. 초당 500회, 30초 동안 발급 시작 전 요청을 보내자 **15,000건 전부가 매번 DB에서 같은 쿠폰 정책을 조회**하고 있었습니다.

여러 최적화를 한 번에 섞으면 어떤 장치가 실제 효과를 냈는지 분리할 수 없기 때문에, **Cache-Aside → Single-Flight → SWR** 순서로 한 단계씩 적용하며 측정했습니다.

### [ 1) 1단계: Redis Cache-Aside로 정책 조회 91.5% 절감 (PR #511) ]

정책 조회를 `GetCouponIssuePolicyUseCase`로 분리해 거절 요청이 쓰기 트랜잭션에 진입하지 않도록 했습니다. 캐시가 낡은 값을 들고 있을 가능성에 대비해, 최종 초과 발급 방어선은 DB의 `issued_quantity < total_quantity` 조건에 남겨뒀습니다.

초당 500회·30초 부하에서 정책 DB 조회는 **15,000건에서 1,278건(-91.5%)**으로 줄고 캐시 적중률은 **91.48%**에 도달했습니다. 다만 응답 시간 p99는 53.34ms에서 103.31ms로 오히려 높아졌고(트랜잭션 경계 변화 및 회차 조건 차이 혼재), 만료 시점마다 수십 건이 동시에 DB로 몰리는 **캐시 스탬피드(Cache Stampede)**가 그대로 남았습니다.

### [ 2) 2단계: Redis 분산 락 + Lua Single-Flight로 스탬피드 제거 (PR #512) ]

TTL이 1초라면 30초 동안 캐시는 약 30번 만료됩니다. 이론상 30번이면 될 DB 조회가 1,278번까지 불어난 원인을 잡기 위해, 캐시가 비었을 때 **단 한 요청만 DB를 조회하고 나머지는 잠시 대기 후 캐시를 읽는 Single-Flight**를 적용했습니다.

다중 인스턴스 환경을 고려해 JVM 락 대신 Redis 분산 락을 썼고, 캐시 확인과 락 획득 사이의 틈을 없애기 위해 Lua 스크립트 한 번으로 `HIT` / `LOAD` / `WAIT`를 판정했습니다. 락 해제는 요청별 UUID 토큰이 일치할 때만 삭제하도록(`src/main/resources/lua/release-lock.lua`) 막았고, 대기 요청은 20ms 간격으로 최대 50회(약 1초)만 재시도하도록 상한을 뒀습니다.

![캐시 스탬피드 방지: Single-Flight 적용 전후 비교](./single-flight-benchmark.png)

같은 부하 조건(TTL 1,000ms, 캐시 미스 인위 지연 100ms)에서 정책 DB 조회는 **1,278건에서 28건(-97.81%)**으로, 캐시 적중률은 **99.81%**까지 개선됐습니다. 만료마다 거의 한 번씩만 DB를 읽은 셈입니다.

하지만 남은 한계도 뚜렷했습니다. 로딩을 맡은 요청이 100ms 걸리면 대기하던 요청도 함께 늦어지면서 **p99가 103.31ms에서 119.64ms로 16.33ms 증가**했습니다.

### [ 3) 3단계: Redis Hash + Lua 4분기 SWR로 대기 지연 해소 (PR #516) ]

쿠폰 발급 정책처럼 아주 짧은 시간 동안 이전 값을 써도 무방한 데이터라면, 만료 시점에 사용자를 기다리게 할 이유가 없었습니다. Redis Hash에 정책 JSON(`value`)과 조회 시각(`fetchedAtMs`)을 함께 저장하고, `fresh` / `stale` / `miss`를 구분하는 **SWR(Stale-While-Revalidate)**을 Lua 스크립트(`src/main/resources/lua/cache-single-flight-swr.lua`)로 구현했습니다.

```lua
local now = tonumber(ARGV[1])
local fetchedAt = tonumber(fetchedAtStr)
if now - fetchedAt < tonumber(ARGV[2]) then
    return {'HIT', value, stockState}
end

local acquired = redis.call('SET', KEYS[2], ARGV[3], 'NX', 'PX', ARGV[4])
if acquired then return {'STALE_REFRESH', value, stockState} end
return {'HIT', value, stockState}
```

![Single-Flight vs SWR 로컬 측정 비교](./swr-benchmark.png)

| 지표 (초당 500회 · 30초) | 캐시 미적용 | Cache-Aside (#511) | Single-Flight (#512) | SWR (#516) |
| --- | ---: | ---: | ---: | ---: |
| 정책 DB 조회 | 15,000회 | 1,278회 | **28회** | 50회 |
| 정책 캐시 적중률 | 0% | 91.48% | 99.81% | **99.99%** |
| 응답 시간 p95 | - | 102.28ms | 83.91ms | **2.99ms** |
| 응답 시간 p99 | 53.34ms | 103.31ms | 119.64ms | **6.12ms** |

SWR은 응답 대기를 없애 p99를 크게 낮췄지만, 기존 값을 돌려주며 백그라운드에서 DB를 갱신하기 때문에 **정책 DB 조회는 28회에서 50회로 22회 늘었습니다.** 캐시 적중률만 보면 좋아 보이지만, DB 조회 수와 p99를 함께 봐야 SWR의 실제 트레이드오프(최신성·백그라운드 부하 vs 꼬리 지연)를 판단할 수 있었습니다.

---

## 3. 불필요한 요청 조기 차단: 매진 빠른 거절과 캐시 침투 방어

정책 캐시를 빠르게 만드는 것과 **조회 자체를 하지 않는 것**은 다른 문제입니다. 이미 답이 정해진 요청(매진된 쿠폰, 존재하지 않는 쿠폰)을 앞단에서 차단했습니다.

### [ 1) 매진 조기 차단: Redis `sold_out` + Caffeine 1초 로컬 캐시 (PR #518, #525) ]

마지막 재고를 차감하는 Lua 스크립트 안에서 `coupon:{id}:sold_out` 키(기본 TTL 24시간)를 원자적으로 함께 기록했습니다. 모든 요청이 Redis 매진 키를 조회하면 Redis가 새 병목이 되므로, 서버 로컬 캐시인 **Caffeine에 결과를 1초(최대 1,000건) 보관**해 1차 방어선으로 뒀습니다.

`CouponService.issue`는 정책 조회보다 앞서 `rejectIfSoldOut`을 호출해 `400/E4003`을 즉시 반환합니다. 재고를 복구·초기화할 때는 같은 Lua 실행(`src/main/resources/lua/initialize-coupon-stock.lua`)에서 재고 설정과 `sold_out` 키 삭제를 함께 처리하고, 현재 서버의 Caffeine 항목도 무효화합니다.

![정책 조회 우선 vs 매진 신호 우선 비교](./soldout-benchmark.png)

매진된 쿠폰에 초당 500회·30초(15,001건) 요청을 보낸 비교 측정에서 정책 DB 조회는 **60회 → 2회(-96.7%)**, 본 측정 p99는 **98.66ms → 29.98ms**로 줄었습니다. 별도 캡처에서는 15,001건이 Redis 조회 **30회**만으로 처리되며 p95 1.82ms, p99 5.35ms를 기록했습니다.

다만 매진 신호를 가장 앞에 두면 만료·삭제 쿠폰이나 중복 요청에도 매진 응답(`E4003`)이 먼저 나갈 수 있어, 오류 우선순위를 제품 규칙으로 합의해야 했습니다.

### [ 2) 캐시 침투 방어: 2초 Negative Cache와 사용자별 Rate Limit (PR #526, #537) ]

존재하지 않는 쿠폰 ID로 요청이 들어오면 캐시가 매번 비어 DB까지 그대로 뚫립니다(Cache Penetration). 요청 패턴에 따라 두 계층으로 막았습니다.

- **같은 없는 ID 반복 요청**: DB 조회가 정상 종료되고 결과가 비었을 때만 기존 정책 키에 **2초 TTL로 '없음' 상태를 캐시(Negative Cache)**합니다. DB 장애나 타임아웃은 절대 캐시하지 않아 장애 복구 후 오탐을 막았습니다. 기존 Single-Flight 락을 공유하므로 동시 요청도 DB 1회로 합쳐집니다.
- **서로 다른 없는 ID 스캔**: 인증된 사용자 ID별 Redis 카운터로 **10초 동안 10건**을 제한하고, 초과 시 `429/E429`와 `Retry-After` 헤더를 반환합니다.

![캐시 침투 방어선과 k6 실측 결과](./defense-flow.png)

격리된 MySQL 8.4.8·Redis 8.0 환경에서 k6로 검증한 결과, 다른 사용자 20명이 같은 없는 ID를 동시에 호출할 때 정책 DB 조회는 **1회**에 그쳤고, 사용자 1명이 10초 동안 서로 다른 없는 ID 100개를 호출하자 **10건만 DB를 조회하고 90건은 `429`(Retry-After 1~10초)**로 차단됐습니다. (PR #537에서 운영 정책 조정으로 임시 롤백 이력이 있으며, 계정 전환 스캔이나 IP 제한은 트래픽 규모에 맞춰 확장할 영역으로 남겼습니다.)

---

## 4. 쓰기 병목 분리: Redis Streams 실험에서 Kafka + DLT 전환까지

앞단 읽기를 아무리 줄여도, 발급 API가 MySQL 커밋까지 기다리면 DB 쓰기 속도가 곧 사용자 응답 시간이 됩니다. 발급 흐름을 **접수(`202 Accepted`)**와 **저장(Worker → MySQL)** 두 단계로 분리했습니다.

### [ 1) Lua 원자 예약과 실패 시 수동 보상 (PR #531) ]

접수 단계에서는 중복 확인(`SISMEMBER`), 재고 차감(`DECR`), 사용자 예약(`SADD`), 매진 플래그(`SET NX`), 스트림 기록(`XADD`)을 단일 Lua 스크립트(`src/main/resources/lua/reserve-coupon-issue.lua`)로 묶었습니다. Redis Lua는 뒤쪽 명령이 실패해도 앞선 쓰기를 자동 롤백하지 않기 때문에, 실패 시 `INCR`·`SREM`·`DEL`로 직접 되돌리는 보상 코드를 명시적으로 넣었습니다.

### [ 2) Redis Streams 벤치마크와 InnoDB 행 락 경합 발견 (PR #531) ]

로컬 환경에서 쿠폰 1개·재고 5,000장, 초당 5,000건 × 30초 조건으로 동기 발급과 Redis Streams(워커 4개)를 비교했습니다.

![동기 발급 vs Redis Streams 로컬 벤치마크](./streams-benchmark.png)

- 전체 응답 p99는 **9.50초 → 2.66초(-72%)**, 완료 요청은 51,890건 → 68,975건으로 늘었고, 성공·DB 발급·보유 쿠폰은 모두 **5,000건으로 정확히 일치**했습니다.
- 하지만 접수부터 DB 커밋까지의 반영 지연 p99는 **(30, 40]초** 구간이었습니다.

더 중요한 발견은 워커 수 실험(초당 500건 × 15초)에서 나왔습니다.

| 실험 조건 | API p99 | 큐 해소 시간 | InnoDB 행 락 대기 |
| --- | ---: | ---: | --- |
| 워커 1개 (단일 행) | **40.71ms** | 23.22초 | - |
| 워커 2개 (단일 행) | - | **8.95초** | - |
| 워커 4개 (단일 행) | **1,306.55ms** | - | **7,089회 · 누적 30,088ms** |
| 워커 4개 (4개 행 분산 대조군) | - | - | **누적 2,734ms (-91%)** |

워커를 4개로 늘렸더니 오히려 API p99가 1,306ms까지 치솟았습니다. 워커들이 **같은 쿠폰 행 하나의 `issued_quantity`를 갱신하느라 InnoDB 행 락을 두고 다퉜기 때문**입니다. 비동기 구조의 처리량은 큐가 아니라 **큐 뒤의 DB 쓰기 패턴**이 결정한다는 점을 수치로 확인했습니다.

### [ 3) Kafka 전환과 DLT 선별 재발행 (PR #563, #567) ]

이후 비동기 전송 계층을 Kafka로 전환했습니다.

![Kafka 기반 쿠폰 비동기 발급 흐름](./kafka-flow.png)

- **At-Least-Once 커밋 순서**: `CouponIssueKafkaConsumer`(`src/main/java/com/book/core/coupon/infrastructure/messaging/CouponIssueKafkaConsumer.java`)에서 `ackMode = "RECORD"`로 설정해 MySQL 저장 트랜잭션이 커밋된 뒤에만 오프셋을 반영합니다. 재전달 시 중복 발급은 기존 발급 이력과 유니크 제약으로 멱등하게 방어합니다.
- **실패 복구(DLT)**: 재시도를 모두 소진한 메시지는 `book.coupon-issuance.redis.v1.DLT` 토픽으로 보내고, 원문과 예외 유형을 `issuance_dlt_log` 테이블에 기록합니다. 운영자는 관리자 API로 **최대 100건씩 선별 재발행**할 수 있습니다.

---

## 5. 분산 저장소 정합성 검증: 읽기 전용 재고 대사

Redis에서 재고를 먼저 차감하고 MySQL에 발급 이력을 저장하면 두 저장소는 단일 트랜잭션으로 묶이지 않습니다. 마지막 1장을 Redis에서 차감한 뒤 MySQL 저장이 실패하면, DB에는 1장이 남아 있는데 Redis는 재고 0과 `sold_out` 키가 남아 모든 요청이 매진으로 거절됩니다.

그렇다고 불일치가 보일 때마다 자동으로 Redis를 덮어쓰는 것은 위험합니다. 비동기 발급이 진행 중인 순간에는 두 값이 일시적으로 다를 수 있고, 섣불리 덮어쓰면 오히려 과발급으로 이어집니다. 그래서 **자동 복구 대신 차이를 정확히 설명하는 읽기 전용 대사(Reconciliation)**를 먼저 만들었습니다(PR #527, #568).

![쿠폰 재고 읽기 전용 대사 판정 흐름](./reconciliation-flow.png)

### [ 원본 직접 조회와 60초 정기 대사 ]

- **MySQL**: QueryDSL의 `leftJoin()` + `count()` 단일 집계 쿼리로 총수량·발급 수량·`owned_coupon` 건수를 한 번에 읽습니다.
- **Redis**: Caffeine 로컬 캐시를 우회해 `MGET`으로 `stock`과 `sold_out` 원본 키를 동시에 읽습니다.
- **판정식**: `전체 수량 - DB 발급 수량 - 미반영 예약(pendingReservations) - Redis 잔량 = 0`을 기준으로 `MATCHED` / `PENDING` / `DRIFT` / `REDIS_STOCK_MISSING` / `SNAPSHOT_CHANGED` 상태를 구분합니다(`src/main/java/com/book/core/coupon/application/result/CouponStockReconciliationResult.java`).

MySQL 8.4.8·Redis 8.0 통합 테스트에서 마지막 1장의 DB 저장을 강제 롤백(`500/E500`)하자, Redis 재고 0과 매진 키가 남아 있는 겉모습이 정상 매진과 똑같음에도 대사는 **"1장 부족 + 잘못된 매진 신호"**로 정확히 분리해 냈습니다. 현재는 `CouponReconciler`가 기본 60초 간격으로 정기 대사를 수행해 불일치를 조기에 감지합니다.

---

## 6. 단계별 선택 기준과 측정 한계·트레이드오프

### [ 상황별 선택 기준표 ]

| 상황 | 권장 접근 | 주의할 트레이드오프 |
| --- | --- | --- |
| 트래픽이 작고 초과 발급 방지가 최우선 | DB `PESSIMISTIC_WRITE` 또는 조건부 UPDATE | 인기 쿠폰 단일 행 경합 시 처리량 급감 |
| 발급 전·실패 요청이 DB 읽기를 압도 | Cache-Aside + Single-Flight | 만료 시점 대기 요청의 꼬리 지연(p99) 증가 |
| 짧은 구간의 낡은 정책 허용 가능, p99 최소화 | SWR(Stale-While-Revalidate) | 백그라운드 갱신으로 DB 조회 횟수 소폭 증가 |
| 매진 후 요청 비중이 매우 큼 | Redis 매진 키 + 짧은 로컬 캐시(Caffeine) | 로컬 TTL 동안 서버 간 미세 불일치 및 오류 우선순위 변화 |
| 피크 트래픽을 API 응답에서 분리해야 함 | Lua 원자 예약 + Kafka + DLT + 정기 대사 | `202` 접수와 실제 반영 사이 지연, 운영 런북·복구 절차 필수 |

### [ 측정 한계와 솔직한 빈틈 ]

이번 글에 담은 수치는 모두 **단일 로컬 환경(Docker MySQL 8.4.8·Redis 8.0)에서의 격리 측정 결과**이며, 운영 트래픽에서 동일한 수치를 보장하지 않습니다.

- **Kafka 전환 후 정량 벤치마크 미측정**: Redis Streams 단계에서는 동기 대비 p99(-72%)와 워커 행 락 경합을 실측했지만, Kafka 전환(#563) 이후의 전후 p50/p95·소비자 지연·DLT 발생률은 동일 부하 조건으로 아직 측정하지 못했습니다.
- **SWR 및 매진 신호 편차**: SWR 재측정 회차에서 p99 감소 폭에 실행 편차가 있었고, 매진 신호 변경 후 워밍업 회차에서는 p99가 383.72ms로 기준을 넘긴 기록이 있습니다.
- **다중 인스턴스 및 Redis 장애 미검증**: 로컬 단일 인스턴스 기준 측정이므로, 다중 서버 간 Caffeine TTL 불일치와 부하 중 Redis 주 노드 장애(복제 전 `202` 유실 가능성)는 `docs/runbooks/coupon-kafka.md` 런북에 운영 경계 조건으로 명시해 뒀습니다.

돌이켜보면 선착순 쿠폰 시스템은 "빠른 기술 하나를 도입해서 끝나는 문제"가 아니었습니다. **정합성 기준선(비관적 락) → 읽기 방어(캐시·Single-Flight·SWR·매진 조기 차단·침투 방어) → 쓰기 분리(Lua·큐·DLT) → 어긋남 감시(정기 대사)**처럼, 한 병목을 풀면 드러나는 다음 병목과 트레이드오프를 하나씩 통제해 나가는 과정이었습니다.

---

## 참고 링크

- 올리브영 테크블로그, 「올리브영 쿠폰 발급 개선 이야기」: https://www.oliveyoung.tech/2022-09-28/Oliveyoung-Coupon-Count-Moving-Redis/
- 올리브영 테크블로그, 「올영세일 선착순 쿠폰, 미발급 0%를 향한 여정」: https://oliveyoung.tech/2025-12-15/fcfs-coupon/
- 올리브영 테크블로그, 「Redis Pub/Sub을 활용한 쿠폰 발급 비동기 처리」: https://www.oliveyoung.tech/2023-08-07/async-process-of-coupon-issuance-using-redis/
- 카카오페이 기술 블로그, 「분산 시스템에서 로컬 캐시 활용하기」: https://tech.kakaopay.com/post/local-caching-in-distributed-systems/
