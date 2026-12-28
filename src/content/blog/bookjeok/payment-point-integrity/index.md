---
visible: true
title: "PG 타임아웃과 이미 써버린 포인트, 어떻게 정합성을 지킬까: 결제 예약과 미회수 원장 설계기"
description: "PG 승인 타임아웃('알 수 없음' 상태)에서 포인트를 예약·확정·해제로 분리하고, 리뷰 삭제로 이미 사용된 보너스 포인트를 예약분 침범 없이 미회수 원장(point_recovery)과 FIFO 상계로 정산하는 정합성 설계 기록입니다."
heroImage: "./payment-state-flow.png"
date: 2026-12-15 22:46:25
tags:
  - 북적북적
  - 결제
  - 포인트
  - 정합성
  - 동시성
series: "북적북적 개발기"
---

결제와 포인트가 함께 움직이는 도메인에서 가장 까다로운 두 가지 정합성 문제—**PG 승인 타임아웃이라는 '알 수 없음' 구간**과 **이미 써버린 리뷰 포인트의 회수**—를 하나의 원장·예약 모델로 풀어낸 기록입니다. 포인트 사용을 `예약 → 확정 / 해제`로 분리해 미확정 결제를 보호하고(PR #496), 리뷰 삭제 시 부족분은 예약분을 건드리지 않은 채 미회수 원장(`point_recovery`)에 남겨 이후 적립·취소·예약 해제 시점마다 FIFO로 자동 상계하도록 구현했습니다(PR #495).

| 단계 | 핵심 문제 | 해결 전략 | 검증 범위 | 관련 PR (머지일) |
| --- | --- | --- | --- | --- |
| 1. 결제 포인트 예약 | PG 승인 타임아웃 시 실패 단정 → 이중 사용, 방치 → 포인트 증발 | 포인트 `예약 → 확정 / 해제`, `Idempotency-Key`, `HasUnconfirmedCheckout` 취소 가드 | 중복 예약·타임아웃 유지·지연 승인 확정·콜백 멱등·만료 해제 회귀 테스트 | #496 (2026-12-06) |
| 2. 미회수 원장 · FIFO 상계 | 리뷰 삭제 시 이미 써버린 포인트 회수 불가, 결제 예약분 침범 위험 | 사용 가능 잔액만 차감 + V87 `point_recovery` 원장 + 적립·복원·예약 해제 시 FIFO 자동 상계 | 단위 1,439건·통합 245건·MySQL 마이그레이션 220건 통과 | #495 (2026-12-15) |

---

## 1. 문제 상황: 돈이 걸린 도메인의 두 가지 애매한 순간

포인트가 연동된 이커머스 결제에서는 "성공 아니면 실패", "잔액이 있으면 차감" 같은 단순한 가정이 깨지는 순간이 반드시 찾아옵니다.

1. **PG 승인 타임아웃은 실패가 아닙니다**: 카드 승인은 PG에서 이미 끝났는데 응답 패킷만 유실될 수 있습니다. 실패로 단정해 포인트를 즉시 돌려주면 뒤늦게 승인이 확인됐을 때 **이중 사용**이 발생하고, 차감한 채 방치하면 실제로 실패한 결제에서 **사용자가 포인트를 잃습니다.**
2. **회수할 보너스 포인트가 이미 없을 수 있습니다**: 리뷰 작성으로 받은 500포인트를 주문에 모두 써버려 잔액이 100포인트뿐인데 리뷰를 삭제하면 어떻게 해야 할까요? 단순 차감으로 음수 잔액을 허용하면 원인을 추적하기 어렵고, 리뷰 삭제 자체를 막는 것도 정책상 납득하기 어렵습니다. 게다가 진행 중인 결제에 **예약된 포인트**를 회수 로직이 건드리면 결제 정합성이 깨집니다.

결국 두 문제 모두 **'지금 당장 단정하거나 강제 차감하지 않고, 중간 상태를 명시적으로 모델링한다'**는 같은 설계 원칙으로 이어졌습니다.

---

## 2. 결제 포인트 예약: '알 수 없음'을 상태로 다루기 (PR #496)

### [ 1) 차감이 아니라 `예약 → 확정 / 해제` 2단계로 분리 ]

![결제 포인트 예약과 '알 수 없음' 상태 전이](./payment-state-flow.png)

- **예약**: 결제 시도를 생성할 때 사용할 포인트를 예약해 다른 결제에서 쓰지 못하게 막습니다.
- **확정**: PG 승인이 확인되면 예약을 확정해 실제 차감으로 전환합니다.
- **해제**: 실패가 확정되거나 미승인 주문이 만료되면 예약을 해제해 포인트를 돌려줍니다.
- **불확실(타임아웃)**: 예약을 풀지 않고 유지한 채 PG 조회로 실제 승인 결과를 확인합니다. **"모르면 실패로 치고 되돌린다"가 아니라 "모르면 붙잡아 두고 확인한다"**가 핵심 원칙입니다.

### [ 2) 멱등 키와 비관적 락 기반 포인트 예약 ]

사용자의 중복 클릭과 네트워크 재시도를 막기 위해 결제 생성 API에 `Idempotency-Key`(`^[A-Za-z0-9_-]{1,100}$`)를 요구하고, 결제 시도마다 `pgOrderId`를 발급해 PG 콜백이 여러 번 도착해도 멱등하게 처리합니다.

포인트 예약은 `findByUserIdForUpdate`로 사용자 잔액을 잠근 뒤 수행하며, 이미 같은 `attemptId`에 예약이 있으면 요청 정보 일치 여부를 검증하고 중복 차감 없이 반환합니다. (`src/main/java/com/book/core/point/application/usecase/ReservePaymentPointsUseCase.java`)

```java
@Transactional
public void execute(final Long userId, final Long attemptId, final BigDecimal amount, final Long paymentId) {
    final PointBalance balance = balances.findByUserIdForUpdate(userId)
        .orElseThrow(() -> new CoreException(ErrorCode.NOT_FOUND_DATA));
    final var existing = reservations.findByAttemptId(attemptId);
    if (existing.isPresent()) {
        final PointReservation reservation = existing.get();
        if (!reservation.userId().equals(userId) || !reservation.paymentId().equals(paymentId)
            || reservation.amount().compareTo(amount) != 0 || reservation.state() != PointReservationState.RESERVED) {
            throw new CoreException(ErrorCode.PAYMENT_INVALID_STATE);
        }
        return;
    }
    balance.reserve(amount);
    reservations.save(new PointReservation(userId, attemptId, amount, paymentId));
}
```

### [ 3) 주문 취소·만료 시 미확정 결제 가드 ]

주문 취소나 만료가 미확정 결제를 덮어쓰면 'PG에서는 승인됐는데 주문은 취소된' 사고가 발생합니다. `HasUnconfirmedCheckoutUseCase`로 미확정 결제 여부를 먼저 확인해 `PG_PENDING` 상태로 막고, 취소·만료가 확정되는 시점에만 `ReleaseActivePaymentReservationUseCase`가 활성 예약을 해제하도록 순서를 강제했습니다.

![북적북적 결제 완료 화면](./payment-complete.png)

---

## 3. 리뷰 포인트 회수: 미회수 원장과 FIFO 자동 상계 (PR #495)

### [ 1) 예약분을 침범하지 않는 회수와 `point_recovery` 원장 ]

![리뷰 포인트 미회수 원장과 FIFO 상계 흐름](./point-recovery-flow.png)

리뷰가 삭제되면 `ReviewService.deleteReview`에서 **결제 예약분을 제외한 사용 가능 잔액까지만 먼저 차감**하고, 부족분은 별도 미회수 원장 테이블(`V87__review_point_recovery.sql`, `point_recovery`)에 기록합니다. 기존 음수 잔액이나 포인트 이력 컬럼을 건드리지 않고 새 테이블만 추가해 배포·롤백 부담을 줄였습니다.

이후 사용자에게 가용 포인트가 생기는 모든 시점마다 **가장 오래된 미회수 건부터 FIFO(선입선출)**로 자동 상계해, 정산 검수나 고객 문의 시 어떤 회수 건이 먼저 정리됐는지 명확하게 설명할 수 있도록 했습니다.

| 상계 시점 | 동작 | 보호 조건 |
| --- | --- | --- |
| 리뷰 삭제 | 사용 가능 잔액까지 차감, 부족분은 `point_recovery` 기록 | 결제 예약분 제외 |
| 리뷰·결제 적립 | 적립분에서 오래된 미회수부터 FIFO 상계 | 사용 가능 잔액 이내 |
| 결제 취소 복원 | 복원된 포인트에서 FIFO 상계 | 사용 가능 잔액 이내 |
| 결제 예약 해제 | 풀린 포인트에서 FIFO 상계 | 잔액·원장 비관적 락 조회 |

### [ 2) 도메인 불변식과 결제 예약 해제 연동 ]

`PointRecovery`(`src/main/java/com/book/core/point/domain/PointRecovery.java`)는 상계 시 `remainingAmount.min(amount)`까지만 차감해 음수 미회수 금액이 만들어지는 일을 원천 차단합니다.

```java
public BigDecimal settle(final BigDecimal amount) {
    if (amount == null || amount.signum() < 0) {
        throw new IllegalArgumentException("상계할 포인트는 0 이상이어야 합니다.");
    }
    final BigDecimal applied = remainingAmount.min(amount);
    remainingAmount = remainingAmount.subtract(applied);
    return applied;
}
```

특히 두 기능이 만나는 지점인 `ReleasePaymentPointsUseCase`(`src/main/java/com/book/core/point/application/usecase/ReleasePaymentPointsUseCase.java`)에서는 잔액 행 락(`findByUserIdForUpdate`) 안에서 예약을 해제하고 곧바로 `settleRecoveries.execute`를 호출해, 동시 요청 간 중복 회수·상계를 막고 이미 `RELEASED` 상태인 요청은 멱등하게 반환합니다.

```java
balance.release(reservation.amount());
reservation.release();
settleRecoveries.execute(balance, reservation.amount(), "RELEASE", attemptId);
```

---

## 4. 검증 범위와 한계·트레이드오프

- **테스트 검증**: PR #496에서 중복 예약 방지, PG 타임아웃 후 예약 유지 및 지연 승인 확정, 콜백 재전송 멱등성, 주문 만료 예약 해제, 원장 롤백을 회귀 테스트로 고정했습니다. PR #495에서는 `./gradlew check`(단위 1,439건, 통합 245건)와 Testcontainers MySQL 기반 `./gradlew mysqlMigrationTest` 220건(`ReviewPointRecoveryMySqlIntegrationTest` 11건 포함)을 통과했습니다.
- **운영 수치 미확인**: PG 타임아웃 발생률, 조회 복구 비율, 실제 운영 환경의 미회수 상계 빈도는 운영 트래픽 기록이 없어 측정하지 못했습니다. 또한 `mysqlMigrationTest`는 기본 CI(`check`)에 포함되지 않아 수동 실행 결과에 근거합니다.
- **예약 구간의 UX 트레이드오프**: PG 결과가 확정될 때까지 사용자 포인트가 묶이므로, 복구가 늦어지면 사용자가 포인트를 쓰지 못하는 시간이 길어집니다. 따라서 예약에는 반드시 만료·해제 정책이 짝으로 붙어야 합니다.
- **의도적으로 좁힌 적용 범위**: 결제 취소 시 결제 적립 포인트를 회수하는 `PAYMENT` 경로는 기존 동작(음수 잔액 가능)을 그대로 두고, 리뷰 삭제 회수와 미회수 상계부터 안전하게 분리해 적용했습니다.

결국 결제와 포인트처럼 돈이 걸린 도메인에서는 **'지금 당장 확정하거나 강제 차감하기'보다 '불확실한 상태와 부족분을 명시적인 원장으로 남기고 순서대로 정리하기'**가 장애에도, 사후 정산에도 가장 정직한 구조였습니다.

---

## 참고 링크

- 카카오페이 기술블로그, 「MSA 환경에서 네트워크 예외를 잘 다루는 방법」: https://tech.kakaopay.com/post/msa-transaction/
- 카카오페이 기술블로그, 「주니어 서버 개발자가 유저향 서비스를 개발하며 마주쳤던 이슈와 해결 방안」: https://tech.kakaopay.com/post/troubleshooting-logs-as-a-junior-developer/
- 토스페이먼츠 기술블로그, 「레거시 결제 원장을 확장 가능한 시스템으로」: https://toss.tech/article/payments-legacy-5
