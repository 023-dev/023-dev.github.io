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

## 문제 상황

쿠폰 재고를 Redis에서 먼저 차감하고 발급 이력을 MySQL에 저장하면, 두 저장소는 하나의 트랜잭션으로 묶이지 않습니다.

마지막 한 장을 Redis에서 차감한 뒤 MySQL 저장이 실패하면 어떻게 될까요.
DB는 롤백되지만, Redis에는 재고 0과 매진 키가 그대로 남습니다.

실제로는 한 장이 남아 있는데 이후 요청은 모두 매진으로 거절됩니다.

그렇다고 숫자만 보고 자동으로 고치는 것도 위험하다고 생각했습니다.
발급이 진행 중일 때는 두 값이 잠시 다를 수 있습니다.
어느 쪽이 틀렸는지 모른 채 Redis를 DB 값으로 덮으면 과발급으로 이어질 수도 있습니다.

그래서 첫 단계는 자동 복구가 아니라, **차이를 정확히 설명할 수 있는 읽기 전용 대사(reconciliation)**로 잡았습니다.

## 접근 방법

![쿠폰 재고 읽기 전용 대사 판정 흐름](./reconciliation-flow.png)

쿠폰 ID 하나를 기준으로 MySQL과 Redis를 차례로 조회하고 비교 결과만 반환합니다.
데이터는 절대 수정하지 않습니다.

판정식은 `(총수량 − DB 발급 수량) − Redis 재고`입니다.
양수면 Redis 재고가 그만큼 부족하고, 음수면 초과라는 뜻입니다.

재고 숫자 하나만으로는 부족해서 세 가지를 따로 확인하기로 했습니다.

1. DB 기준 재고가 남아 있는데 `sold_out` 키가 있으면 잘못된 매진 신호로 표시합니다.
2. DB의 발급 수량과 발급 이력 건수가 서로 다른지도 확인합니다.
3. Redis 재고 키가 없는 경우를 재고 0과 구분합니다.

키가 없다는 것은 아직 초기화되지 않았거나 만료된 상태일 수 있기 때문에, 0으로 단정하면 안 된다고 판단했습니다.

## 구현

MySQL은 `CouponQueryRepository`의 읽기 전용 조회로 접근했습니다.
QueryDSL의 `leftJoin()`과 `count()`로 쿠폰과 발급 이력을 집계해, 쿼리 한 번으로 총수량·발급 수량·발급 이력 건수를 읽습니다.
발급 이력이 0건인 쿠폰도 빠짐없이 조회됩니다.

Redis는 로컬 캐시인 Caffeine을 거치지 않고 `MGET`으로 `stock`과 `sold_out`을 함께 읽었습니다.

대사의 목적은 원본 상태 확인입니다.
캐시에 남은 오래된 매진 신호를 읽으면 판정 자체가 틀어질 수 있습니다.
두 키를 한 번에 읽어 조회 시점 차이도 줄였습니다.

판정 결과 객체는 기대 재고와 실제 Redis 재고의 차이, 이력 건수 불일치, 잘못된 매진 신호 여부를 메서드로 명확하게 드러냅니다. (`bookjeok` 현재 구현 기준: `src/main/java/com/book/core/coupon/application/result/CouponStockReconciliationResult.java`)

```java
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
```

## 결과와 수치

MySQL 8.4.8·Redis 8.0 통합 테스트에서 마지막 1장의 발급 이력 저장을 실패시켜 정상 매진과 비교했습니다.

DB 롤백 상황(`500/E500`)에서는 DB 발급 수량과 이력이 0/0, DB 기준 남은 재고가 1장인데 Redis 재고는 0이고 매진 키가 남아 있었습니다.
대사는 이를 "1장 부족, 잘못된 매진 신호"로 정확히 판정했습니다.

정상 발급(`200 OK`)에서는 1/1, 남은 재고 0, Redis 재고 0과 매진 키로 "정상 매진"을 반환했습니다.
겉으로는 둘 다 Redis 재고 0이지만, 대사는 두 상황을 분명히 구분합니다.

로컬 `./gradlew check`에서 일반 테스트 1,160개와 통합 테스트 217개가 통과했습니다.

다만 이것은 판정 로직에 대한 검증입니다.
운영에서 불일치가 얼마나 자주 발생하는지나 자동 복구까지의 시간은 측정하지 않았고, 그 부분은 아직 미확인입니다.

## 배운 점과 트레이드오프

읽기 전용으로 제한한 것은 의도적인 선택이었습니다.

검출과 복구를 한 번에 만들면, 판정이 틀렸을 때 데이터까지 틀어질 수 있습니다.
먼저 **"얼마나, 어느 방향으로 다른가"**를 신뢰할 수 있게 만든 뒤에야 복구 정책을 논의할 수 있다고 생각합니다.

한계도 분명합니다.
MySQL과 Redis를 차례로 읽는 사이 발급이 일어나면 그 순간의 차이로 오판할 수 있습니다.
그래서 이 대사는 발급이 멈춘 시점이나, 차이를 확정하기 전 재확인하는 용도에 가깝습니다.

주기 실행과 알림, 그리고 어느 조건에서 자동 보정을 허용할지는 다음 단계의 과제로 남겼습니다.

두 저장소를 함께 쓰는 구조에서 불일치는 예외가 아니라 설계에 포함해야 할 상태인 것 같습니다.
막는 것만큼, 어긋났을 때 알아차리고 설명할 수 있는 장치가 꼭 필요했습니다.

## 참고 링크

- 올리브영 테크블로그, 「올영세일 선착순 쿠폰, 미발급 0%를 향한 여정」: https://oliveyoung.tech/2025-12-15/fcfs-coupon/
- 올리브영 테크블로그, 「Redis Pub/Sub을 활용한 쿠폰 발급 비동기 처리」: https://oliveyoung.tech/2023-08-07/async-process-of-coupon-issuance-using-redis/
- 카카오페이 기술 블로그, 「MSA 환경에서 네트워크 예외를 잘 다루는 방법」: https://tech.kakaopay.com/post/msa-transaction/
