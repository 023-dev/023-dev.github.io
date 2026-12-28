---
visible: false
title: "Redis는 매진, DB는 한 장 남음: 쿠폰 재고 읽기 전용 대사 만들기"
date: 2026-12-20 12:00:00
tags:
  - 북적북적
  - 쿠폰
  - Redis
  - MySQL
  - 정합성
series: "북적북적 개발기"
---

## 1. 문제 상황: Redis는 매진인데 DB에는 한 장이 남아 있었다

쿠폰 재고를 Redis에서 먼저 차감하고 발급 이력을 MySQL에 저장하면, 두 저장소는 하나의 트랜잭션으로 묶이지 않습니다.

마지막 한 장을 Redis에서 차감한 뒤 MySQL 저장이 실패하면 어떻게 될까요?

1. MySQL 트랜잭션은 롤백되어 발급 수량과 이력이 늘어나지 않습니다.
2. 하지만 Redis에는 이미 차감된 **재고 0과 `sold_out` 키**가 그대로 남습니다.
3. 실제로는 쿠폰이 한 장 남아 있는데, 이후 들어오는 모든 요청이 매진으로 거절됩니다.

그렇다고 두 숫자가 다르다고 해서 **자동으로 Redis를 덮어쓰는 것도 위험**하다고 생각했습니다.
발급이 진행 중일 때는 두 값이 잠시 어긋날 수 있고, 어느 쪽이 틀렸는지 모른 채 DB 값으로 덮으면 오히려 **과발급**으로 이어질 수도 있습니다.

그래서 첫 단계는 자동 복구가 아니라, **차이를 정확히 설명할 수 있는 읽기 전용 대사(reconciliation)**로 잡았습니다.

---

## 2. 접근 방법: 판정식과 세 가지 이상 신호

![쿠폰 재고 읽기 전용 대사 판정 흐름](./reconciliation-flow.png)

쿠폰 ID 하나를 기준으로 MySQL과 Redis를 차례로 조회하고 비교 결과만 반환합니다.
기본 판정식은 아래와 같습니다.

```text
stockDifference = (총수량 - DB 발급 수량) - Redis 재고
```

- **양수**: Redis 재고가 그만큼 **부족**함
- **음수**: Redis 재고가 그만큼 **초과**됨

재고 숫자 하나만으로는 놓치는 경우가 있어, 세 가지 신호를 따로 확인하기로 했습니다.

| 확인 항목 | 이상 상태 의미 |
| --- | --- |
| 잘못된 매진 신호 | DB 기준 기대 재고가 남아 있는데 `sold_out` 키가 존재함 |
| 발급 이력 건수 불일치 | DB `issued_quantity`와 `owned_coupon` 행 건수가 서로 다름 |
| Redis 키 누락 | 키가 없는 상태를 재고 `0`과 구분 (미초기화·만료 가능성) |

---

## 3. 실제 구현: 원본 직접 조회와 판정 모델

### [ 1) QueryDSL 단일 집계 쿼리와 Caffeine 우회 ]

MySQL은 `CouponQueryRepository`의 읽기 전용 조회로 접근했습니다.
QueryDSL의 `leftJoin()`과 `count()`로 쿠폰과 발급 이력을 집계해, **쿼리 한 번으로 총수량·발급 수량·발급 이력 건수**를 읽습니다.
발급 이력이 0건인 쿠폰도 빠짐없이 조회됩니다.

Redis는 로컬 캐시인 Caffeine을 거치지 않고 **`MGET`으로 `stock`과 `sold_out`을 함께 읽었습니다.**
대사의 목적은 원본 상태 확인이므로, 로컬 캐시에 남은 오래된 매진 신호를 읽으면 판정 자체가 틀어지기 때문입니다.
두 키를 한 번에 읽어 조회 시점 차이도 줄였습니다.

### [ 2) 판정 결과를 명확히 드러내는 Result 레코드 ]

`bookjeok` 현재 구현에서는 여기에 스냅샷 안정성(`stableSnapshot`)과 미반영 예약(`pendingReservations`)까지 더해, 진행 중인 요청과 진짜 불일치를 더 정확하게 구분합니다. (`src/main/java/com/book/core/coupon/application/result/CouponStockReconciliationResult.java`)

```java
public record CouponStockReconciliationResult(long couponId, Instant observedAt, int totalQuantity, int issuedQuantity,
    long ownedCouponCount, Integer redisStock, boolean soldOutSignalPresent, long pendingReservations, boolean stableSnapshot) {
    public long expectedStock() {
        return (long) totalQuantity - issuedQuantity - pendingReservations;
    }

    public boolean hasUnexpectedSoldOutSignal() {
        return stableSnapshot && soldOutSignalPresent && expectedStock() > 0;
    }

    public CouponReconcileOutcome outcome() {
        if (!stableSnapshot) {
            return CouponReconcileOutcome.SNAPSHOT_CHANGED;
        }
        if (redisStock == null) {
            return CouponReconcileOutcome.REDIS_STOCK_MISSING;
        }
        if (redisStock < 0 || stockDifference() != 0 || hasIssuanceCountMismatch() || hasUnexpectedSoldOutSignal()) {
            return CouponReconcileOutcome.DRIFT;
        }
        return pendingReservations > 0 ? CouponReconcileOutcome.PENDING : CouponReconcileOutcome.MATCHED;
    }
}
```

---

## 4. 결과와 수치: 겉으로는 같은 '재고 0', 대사는 구분했다

MySQL 8.4.8·Redis 8.0 통합 테스트에서 마지막 1장의 발급 이력 저장을 실패시켜 정상 매진과 비교했습니다.

| 비교 항목 | DB 롤백 상황 (`500/E500`) | 정상 발급 (`200 OK`) |
| --- | --- | --- |
| DB 발급 수량 / 이력 건수 | `0 / 0` | `1 / 1` |
| DB 기준 남은 재고 | `1장` | `0장` |
| Redis 재고 / 매진 키 | `0` / 존재 | `0` / 존재 |
| 대사 판정 결과 | **1장 부족, 잘못된 매진 신호** | **정상 매진** |

겉으로 보면 두 경우 모두 Redis 재고가 `0`이고 매진 키가 붙어 있습니다.
하지만 대사는 이 둘을 정확하게 구분합니다.

로컬 `./gradlew check`에서 **일반 테스트 1,160개와 통합 테스트 217개**가 통과했습니다.
다만 이것은 판정 로직에 대한 검증입니다.
운영에서 불일치가 얼마나 자주 발생하는지나 자동 복구까지의 시간은 측정하지 않았고, 그 부분은 아직 미확인입니다.

---

## 5. 배운 점과 트레이드오프

**읽기 전용으로 제한한 것은 의도적인 선택이었습니다.**

검출과 복구를 한 번에 만들면, 판정이 틀렸을 때 데이터까지 틀어질 수 있습니다.
먼저 **"얼마나, 어느 방향으로 다른가"**를 신뢰할 수 있게 만든 뒤에야 복구 정책을 논의할 수 있다고 생각합니다.

한계도 분명합니다.
MySQL과 Redis를 차례로 읽는 사이 발급이 일어나면 그 순간의 차이로 오판할 수 있습니다.
그래서 이 대사는 발급이 멈춘 시점이나, 차이를 확정하기 전 재확인하는 용도에 가깝습니다.

두 저장소를 함께 쓰는 구조에서 불일치는 예외가 아니라 설계에 포함해야 할 상태인 것 같습니다.
막는 것만큼, **어긋났을 때 알아차리고 설명할 수 있는 장치**가 꼭 필요했습니다.

---

## 참고 링크

- 올리브영 테크블로그, 「올영세일 선착순 쿠폰, 미발급 0%를 향한 여정」: https://oliveyoung.tech/2025-12-15/fcfs-coupon/
- 올리브영 테크블로그, 「Redis Pub/Sub을 활용한 쿠폰 발급 비동기 처리」: https://oliveyoung.tech/2023-08-07/async-process-of-coupon-issuance-using-redis/
- 카카오페이 기술 블로그, 「MSA 환경에서 네트워크 예외를 잘 다루는 방법」: https://tech.kakaopay.com/post/msa-transaction/
