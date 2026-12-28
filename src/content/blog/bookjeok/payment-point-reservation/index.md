---
visible: false
title: "PG 타임아웃은 실패가 아니다: 결제 포인트 예약으로 '알 수 없음'을 다루기"
date: 2026-12-12 11:00:00
tags:
  - 북적북적
  - 결제
series: "북적북적 개발기"
---

## 1. 문제 상황: 응답이 없다는 것은 실패했다는 뜻이 아니다

결제에서 가장 다루기 어려운 순간은 PG(결제대행) 승인 요청을 보냈는데 응답이 오지 않을 때였습니다.

일반적인 API 호출에서는 타임아웃을 실패로 간주하고 다시 시도하거나 롤백하곤 합니다.
하지만 결제에서는 **타임아웃이 실패를 뜻하지 않습니다.**

PG 쪽에서는 이미 카드 승인이 끝났는데, 그 응답 패킷만 우리 서버에 도착하지 않았을 수 있기 때문입니다.
즉 결제 결과는 성공과 실패 두 가지가 아니라, **'알 수 없음'까지 세 가지**로 나뉩니다.

북적북적의 결제에는 포인트가 함께 쓰입니다.
이 '알 수 없음' 구간에서 포인트를 어떻게 다루느냐가 큰 고민이었습니다.

| 타임아웃 시점의 잘못된 처리 | 생길 수 있는 사고 |
| --- | --- |
| 실패로 단정하고 포인트 즉시 반환 | 뒤늦게 PG 승인이 확인되면 같은 포인트가 다른 결제에도 쓰인 상태가 됨 |
| 차감한 채로 방치 | 실제로는 승인이 실패했는데 사용자가 쓰지도 않은 포인트를 잃음 |

어느 쪽으로 단정해도 돈과 직결되는 사고가 나는 구간이라, **단정하지 않는 상태**가 필요하다고 생각했습니다.

---

## 2. 접근 방법: 차감이 아니라 '예약'으로 분리하기

그래서 포인트 사용을 차감 한 단계가 아니라 **예약 → 확정 / 해제** 두 단계로 나눴습니다.

![결제 포인트 예약과 '알 수 없음' 상태 전이](./payment-state-flow.png)

1. 결제 시도를 만들 때 사용할 포인트를 **예약**해 두고, 다른 결제에서 쓰지 못하게 막습니다.
2. PG 승인이 확인되면 예약을 **확정**해 실제 차감으로 바꿉니다.
3. 실패가 확정되거나 미승인 주문이 만료되면 예약을 **해제**해 포인트를 돌려줍니다.

핵심은 승인 결과가 불확실할 때의 동작이었습니다.
타임아웃처럼 결과를 모르는 경우에는 **예약을 풀지 않고 유지한 채, PG 조회로 실제 승인 결과를 확인**합니다.
주문 기한 안에 발생한 PG 승인은 늦게 조회되더라도 처리하도록 했습니다.

'모르면 실패로 치고 되돌린다'가 아니라 **'모르면 붙잡아 두고 확인한다'**를 이 설계의 원칙으로 삼았습니다.

---

## 3. 실제 구현: 멱등 키, 예약, 취소·만료 가드

### [ 1) 멱등 키와 결제 시도 식별자 ]

예약만으로는 사용자의 중복 클릭이나 네트워크 재시도를 막을 수 없습니다.
그래서 결제 생성 API에 `Idempotency-Key` 헤더를 요구했습니다.

- 키 형식은 `[A-Za-z0-9_-]{1,100}` 패턴으로 검증합니다.
- 같은 키로 다시 요청이 오면 새로운 결제 시도를 또 만들지 않습니다.

결제 시도마다 `pgOrderId`를 발급해 반환하고, PG의 성공·실패 콜백은 이 식별자로 결제 시도를 조회합니다.
콜백이 여러 번 재전송돼도 이미 처리된 시도인지 식별할 수 있어, 중복 승인이나 중복 차감으로 이어지지 않습니다.

정률 쿠폰의 실제 할인액도 새 결제와 재시도 양쪽에 동일하게 적용해, 재시도 과정에서 결제 금액이 달라지는 경우를 없앴습니다.

### [ 2) 포인트 예약 UseCase ]

포인트 예약은 비관적 락(`findByUserIdForUpdate`)으로 사용자 포인트 잔액을 잠근 뒤 진행합니다.
이미 같은 `attemptId`에 예약이 있으면, 요청 정보가 동일한지 확인하고 중복 차감 없이 그대로 반환합니다. (`bookjeok`: `src/main/java/com/book/core/point/application/usecase/ReservePaymentPointsUseCase.java`)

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

### [ 3) 취소·만료 시 미확정 결제 가드 ]

예약의 생명주기는 주문의 생명주기와 묶었습니다.
주문 취소나 만료를 처리할 때 미확정 결제(`HasUnconfirmedCheckout`)가 남아 있으면 `PG_PENDING` 상태로 막아, 결과가 확정되지 않은 결제를 취소로 덮어쓰지 않습니다. (`bookjeok`: `src/main/java/com/book/core/payment/application/usecase/HasUnconfirmedCheckoutUseCase.java`)

```java
@Transactional(propagation = Propagation.MANDATORY, readOnly = true)
public boolean execute(final Long orderId) {
    final var payment = payments.findByOrderId(orderId);
    if (payment.isEmpty() || payment.get().state() != PaymentState.READY || payment.get().paidAmount().signum() == 0) {
        return false;
    }
    return attempts.findLatestByPaymentId(payment.get().id()).isEmpty();
}
```

반대로 취소·만료가 확정되는 시점에는 활성 예약(`ReleaseActivePaymentReservation`)을 해제해 포인트가 묶인 채 남지 않게 했습니다. (`bookjeok`: `src/main/java/com/book/core/payment/application/usecase/ReleaseActivePaymentReservationUseCase.java`)

```java
@Transactional(propagation = Propagation.MANDATORY)
public void execute(final String orderKey) {
    final Order order = lockOrder.execute(orderKey);
    payments.findByOrderId(order.id())
        .flatMap(payment -> attempts.findLatestByPaymentId(payment.id()))
        .ifPresent(attempt -> {
            if (attempt.state() == PaymentAttemptState.READY) {
                attempt.fail();
                releasePoints.execute(order.userId(), attempt.id());
            }
        });
}
```

이 가드가 없으면 'PG에서는 승인됐는데 주문은 취소된' 상태가 만들어질 수 있습니다.
취소가 결제를 이기는 것이 아니라, **결제 결과가 확정된 뒤에야 취소가 진행되도록 순서를 강제**했습니다.

![북적북적 결제 완료 화면 (V3 최종 시연 캡처)](./payment-complete.png)

---

## 4. 결과와 회귀 테스트로 고정한 범위

이 변경은 PR #496으로 반영됐고, 아래 시나리오를 회귀 테스트로 고정했습니다.

- 포인트 중복 예약 방지
- PG 승인 타임아웃 발생 후 예약 유지
- 타임아웃 뒤 늦게 조회된 승인 확정(중복 차감 없음)
- PG 콜백 재전송 시 멱등 처리
- 실패 후 재시도와 주문 만료 시 예약 해제
- 결제 및 취소 원장 롤백

다만 운영 수치는 아직 말할 수 없습니다.
PG 타임아웃 발생률, 조회로 복구된 비율, 중복 차감 건수 같은 숫자는 측정된 기록이 없어 미확인입니다.

---

## 5. 배운 점과 트레이드오프

예약 방식의 비용은 분명합니다.
결과가 확정될 때까지 사용자의 가용 포인트가 묶이므로, 복구가 늦어지면 사용자는 포인트를 쓰지 못하는 시간만큼 불편을 겪습니다.

그래서 예약에는 반드시 만료와 해제 경로가 함께 설계돼야 하고, **'언제까지 붙잡아 둘 것인가'**가 정책으로 정해져야 한다고 생각합니다.

돌이켜보면 이 작업은 결제 기능을 하나 추가한 것이 아니라, **외부 시스템의 응답을 신뢰할 수 없는 구간을 상태로 모델링한 일**이었습니다.
성공과 실패 사이에 '알 수 없음'을 명시적인 상태로 두고, 그 상태에서는 되돌리지도 확정하지도 않은 채 확인 절차를 거치게 하는 것.

결제처럼 돈이 걸린 도메인에서는 이 중간 상태의 설계가 기능 자체만큼 중요하다는 걸 배웠습니다.

---

## 참고 링크

- 카카오페이, 「MSA 환경에서 네트워크 예외를 잘 다루는 방법」: https://tech.kakaopay.com/post/msa-transaction/
- 토스페이먼츠, 「레거시 결제 원장을 확장 가능한 시스템으로」: https://toss.tech/article/payments-legacy-5
- 카카오페이, 「주니어 서버 개발자가 유저향 서비스를 개발하며 마주쳤던 이슈와 해결 방안」: https://tech.kakaopay.com/post/troubleshooting-logs-as-a-junior-developer/
