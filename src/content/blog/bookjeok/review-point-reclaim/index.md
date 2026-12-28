---
visible: false
title: "이미 써버린 리뷰 포인트, 어떻게 회수할까 — 미회수 원장과 FIFO 상계"
date: 2026-12-12 10:00:00
tags:
  - 북적북적
  - 포인트
series: "북적북적 개발기"
---

## 1. 문제 상황: 이미 써버린 보너스 포인트

북적북적에서는 리뷰를 쓰면 보너스 포인트가 적립됩니다.
그런데 사용자가 리뷰를 삭제하면 그 보너스 포인트는 회수되어야 합니다.

문제는 **회수 시점에 사용자가 이미 포인트를 써버렸을 수 있다**는 점이었습니다.
예를 들어 리뷰로 500포인트를 받았는데 주문에 모두 써 버려 현재 잔액이 100포인트뿐이라면 어떻게 해야 할까요?

- **단순 차감으로 음수 잔액 허용**: 나중에 왜 마이너스가 됐는지, 어떤 리뷰 때문인지 추적이 어렵습니다.
- **리뷰 삭제를 막기**: 사용자 경험상 납득하기 어렵고, 운영 정책과도 맞지 않습니다.

또 하나의 변수는 **결제 예약**이었습니다.
결제 진행 중 예약된 포인트는 아직 사용이 확정되지 않은 금액입니다.
회수나 상계가 이 예약분을 건드리면 진행 중인 결제와 충돌할 수 있습니다.

그래서 회수 가능한 금액은 반드시 **예약을 제외한 사용 가능 잔액**으로 한정해야 했습니다.

---

## 2. 접근 방법: 부족분을 별도 원장에 남기고 FIFO로 상계하기

해결책은 결국 **부족분을 잊지 않는 것**이었습니다.

![리뷰 포인트 미회수 원장과 FIFO 상계 흐름](./point-recovery-flow.png)

리뷰 삭제 시에는 사용 가능한 잔액까지만 먼저 차감하고, 모자란 금액은 별도의 **미회수 원장(`point_recovery`)**에 기록합니다.
이후 사용자가 다시 포인트를 얻거나 쓸 수 있게 되는 시점마다, 그 포인트에서 미회수 금액을 자동으로 상계합니다.

### [ 한눈에 보는 상계 흐름 ]

| 시점 | 동작 | 제한 |
| --- | --- | --- |
| 리뷰 삭제 | 사용 가능 잔액까지 차감, 부족분은 미회수 원장에 기록 | 예약분 제외 |
| 리뷰·결제 적립 | 적립분에서 오래된 미회수부터 FIFO 상계 | 사용 가능 잔액 이내 |
| 결제 취소 복원 | 복원된 포인트에서 미회수 상계 | 사용 가능 잔액 이내 |
| 결제 예약 해제 | 풀린 포인트로 미회수 상계 | 잔액·원장 잠금 조회 |

### [ 왜 FIFO(선입선출) 순서를 골랐을까? ]

미회수 건이 여러 개 쌓여 있을 때 상계 순서가 모호하면, 나중에 고객 문의나 정산 검수 때 설명하기가 어려워집니다.
**가장 오래된 미회수 건부터 먼저 상계하는 FIFO(선입선출)**를 적용해, 어떤 회수 건이 먼저 정리됐는지 항상 명확하게 설명할 수 있도록 했습니다.

---

## 3. 실제 구현: 도메인 불변식, 잠금 조회, 최소 스키마 변경

### [ 1) 리뷰 삭제 회수와 원장 도메인 ]

리뷰 삭제 경로는 `ReviewService.deleteReview`에서 `deductPointUseCase.reclaim(userId, PointType.REVIEW, reviewId, pointAmount)`를 호출합니다.
이 `REVIEW` 회수는 예약을 제외한 사용 가능 잔액까지만 차감하고, 부족분은 미회수 원장에 저장합니다.

원장 도메인 객체인 `PointRecovery`는 생성 시점과 상계 시점 모두에서 불변식을 직접 지킵니다. (`bookjeok`: `src/main/java/com/book/core/point/domain/PointRecovery.java`)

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

상계 요청 금액이 남은 미회수 금액보다 크더라도 `remainingAmount.min(amount)`까지만 차감해, 음수 미회수 금액이 만들어지는 일을 원천 차단합니다.

### [ 2) 결제 예약 해제와 동시성 잠금 조회 ]

결제 예약이 해제될 때는 `ReleasePaymentPointsUseCase`가 풀린 포인트로 미회수를 상계합니다. (`bookjeok`: `src/main/java/com/book/core/point/application/usecase/ReleasePaymentPointsUseCase.java`)

```java
@Transactional
public void execute(final Long userId, final Long attemptId) {
    final PointBalance balance = balances.findByUserIdForUpdate(userId)
        .orElseThrow(() -> new CoreException(ErrorCode.NOT_FOUND_DATA));
    final PointReservation reservation = reservations.findByAttemptId(attemptId)
        .orElseThrow(() -> new CoreException(ErrorCode.PAYMENT_INVALID_STATE));
    if (!reservation.userId().equals(userId)) {
        throw new CoreException(ErrorCode.PAYMENT_INVALID_STATE);
    }
    if (reservation.state() == PointReservationState.RELEASED) {
        return;
    }
    if (reservation.state() != PointReservationState.RESERVED) {
        throw new CoreException(ErrorCode.PAYMENT_INVALID_STATE);
    }
    balance.release(reservation.amount());
    reservation.release();
    settleRecoveries.execute(balance, reservation.amount(), "RELEASE", attemptId);
}
```

잔액(`findByUserIdForUpdate`)과 미회수 원장을 잠금 조회해, 동시에 들어온 요청이 같은 금액을 중복으로 회수하거나 상계하지 않도록 막았습니다.
이미 `RELEASED` 상태라면 조용히 반환해 멱등성도 함께 지킵니다.

### [ 3) 최소 스키마 변경: 새 테이블만 추가 ]

스키마 변경은 일부러 최소화했습니다.
기존 음수 잔액과 포인트·이력 컬럼은 건드리지 않고, 새 미회수 테이블만 추가하는 마이그레이션(`V87__review_point_recovery.sql`)으로 구성했습니다.

기존 데이터를 변환하지 않으니 배포와 롤백의 부담이 훨씬 줄었습니다.

---

## 4. 결과와 수치: 테스트로 확인한 범위

2026-12-08 최신 main(V86)을 병합한 상태에서 `./gradlew check`로 **단위 테스트 1,439개와 통합 테스트 245개**가 통과했습니다.
여기에 Testcontainers MySQL 기반의 `./gradlew mysqlMigrationTest` **220개**도 통과했습니다.

| 테스트 구분 | 통과 건수 | 비고 |
| --- | ---: | --- |
| 단위 테스트 (`check`) | 1,439개 | 도메인 불변식·유스케이스 로직 |
| 통합 테스트 (`check`) | 245개 | Spring Context 연동 |
| MySQL 마이그레이션 테스트 | 220개 | `ReviewPointRecoveryMySqlIntegrationTest` 11개 포함 |

다만 확인하지 못한 범위도 분명히 남겨 두고 싶습니다.
실제 운영 데이터와 운영 환경에서는 검증하지 않았습니다.
또 `mysqlMigrationTest`는 `check`에 포함되지 않아 CI에서 자동으로 실행되지 않으므로, 이 테스트는 수동 실행 결과를 근거로 삼아야 합니다.

---

## 5. 배운 점과 트레이드오프

이번 작업에서 가장 중요했던 판단은 **범위를 좁히는 것**이었습니다.

결제 취소 때 결제 적립 포인트를 회수하는 `PAYMENT` 경로는 기존 동작 그대로 두었습니다.
그 경로에서는 여전히 잔액이 음수가 될 수 있습니다.
리뷰 삭제 회수와 미회수 상계만 분리해 먼저 안전하게 만드는 쪽을 선택했습니다.

포인트처럼 돈과 닮은 도메인에서는 **'지금 당장 다 갚게 하기'보다 '부족분을 기록하고, 다음 기회에 순서대로 정리하기'**가 사용자에게도 시스템에게도 설명하기 쉬웠습니다.
원장에 남긴 기록이 곧 정책의 근거가 되기 때문입니다.

남은 `PAYMENT` 경로의 음수 잔액 문제는 다음 과제로 분리해 두었습니다.

---

## 참고 링크

- 카카오페이 기술 블로그, 「주니어 서버 개발자가 유저향 서비스를 개발하며 마주쳤던 이슈와 해결 방안」: https://tech.kakaopay.com/post/troubleshooting-logs-as-a-junior-developer/
- 토스 기술 블로그, 「레거시 결제 원장을 확장 가능한 시스템으로」: https://toss.tech/article/payments-legacy-5
