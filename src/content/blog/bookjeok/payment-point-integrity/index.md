---
visible: true
title: "결제와 포인트의 불확실한 상태를 다루는 방법"
description: "승인 결과를 알 수 없는 PG 타임아웃과 이미 써 버린 보너스 포인트 회수를 억지 음수 잔액 없이 상태와 원장으로 풀어낸다."
heroImage: "./thumbnail.png"
date: 2026-12-15 22:46:25
tags:
  - 결제
  - 포인트
  - 정합성
  - 동시성
---

예제 코드 속의 결제는 언제나 명쾌하다. 카드 승인이 성공하면 포인트를 차감하고, 실패하면 아무 일도 없었던 것처럼 되돌린다. 보너스 포인트 회수도 마찬가지다. 리뷰를 지우면 적립해 주었던 500포인트를 잔액에서 빼면 그만이다.

하지만 실제 운영 환경에서는 '성공 아니면 실패', '잔액이 있으면 차감'이라는 깔끔한 이분법이 깨지는 순간이 반드시 찾아온다. 카드 승인을 중계하는 결제 대행사(PG사)로 승인 요청을 보냈는데 응답 패킷만 도중에 끊겨 **승인이 났는지 안 났는지 알 수 없는 상태**에 빠지기도 하고, 리뷰를 써서 받은 500포인트를 이미 다른 책 결제에 다 써 버린 뒤에 리뷰를 삭제하는 사용자도 나타난다.

돈과 직결된 도메인에서 이 애매한 순간들을 어설프게 단정해 처리하면 곧바로 이중 사용이나 포인트 증발 사고로 이어진다. 불확실한 시간과 부족한 잔액을 억지로 뭉개지 않으려면 상태를 어떻게 모델링해야 할까?

## 타임아웃은 실패가 아니다

사용자가 보유 포인트 3,000원을 섞어 책을 결제하는 장면을 떠올려 보자. 백엔드가 포인트를 먼저 깎고 PG사에 카드 승인을 요청했는데 5초 동안 응답이 없어 타임아웃 예외가 떨어졌다. 이때 서버는 포인트를 어떻게 해야 할까?

만약 타임아웃을 실패로 간주해 3,000포인트를 즉시 사용자 잔액으로 돌려주면 위험한 틈이 열린다. PG사 내부에서는 이미 카드 승인이 완료되었고 응답만 유실된 상태였다면, 사용자는 돌려받은 3,000포인트로 다른 책을 하나 더 살 수 있게 되어 **포인트 이중 사용**이 터진다. 그렇다고 반대로 처음부터 포인트를 확정 차감한 채 타임아웃을 방치하면, 실제로 PG 승인이 나지 않았던 결제에서 **사용자의 생돈 같은 포인트만 증발**해 버린다.

> 외부 결제 결과를 알 수 없을 때의 원칙은 '실패로 치고 되돌린다'가 아니라 '붙잡아 두고 확인한다'여야 한다.

결국 포인트는 결제 시점에 곧장 깎아 버릴 대상이 아니라, 외부 승인 결과가 확정될 때까지 잠시 묶어 두는 중간 상태를 가져야 했다.

## 차감 대신 예약이라는 중간 상태

이 문제를 풀기 위해 포인트 사용을 단번에 차감하지 않고 **`예약(RESERVED)` → `확정` 또는 `해제`**의 2단계 상태 전이로 분리했다.

<figure class="bv-figure">
  <div class="bv-header">
    <p class="bv-title">결제 포인트 예약(RESERVED)과 PG 타임아웃 상태 전이</p>
    <p class="bv-subtitle">타임아웃을 실패로 단정해 포인트를 돌려주지 않고, 예약을 유지한 채 PG 대사로 최종 확정·해제를 결정합니다.</p>
  </div>
  <svg class="bv-svg" viewBox="0 0 760 288" role="img" aria-label="결제 시도 시 포인트를 RESERVED 상태로 묶고, PG 승인 시 확정, 거절 시 해제하며, 타임아웃 발생 시 PG_PENDING으로 예약을 유지해 이중 사용과 포인트 증발을 막는 상태 전이 다이어그램">
    <!-- Step 1: Reserve -->
    <rect x="18" y="96" width="166" height="96" rx="12" fill="var(--bv-node)" stroke="var(--bv-border)" />
    <text x="101" y="128" text-anchor="middle" fill="var(--bv-ink)" font-size="12.5" font-weight="600">1. 결제 시도 · 예약</text>
    <text x="101" y="149" text-anchor="middle" fill="var(--bv-muted)" font-size="11.5">Idempotency-Key 검증</text>
    <text x="101" y="167" text-anchor="middle" fill="var(--bv-muted)" font-size="11.5">잔액 잠금 → RESERVED</text>

    <line x1="190" y1="144" x2="228" y2="144" stroke="var(--bv-muted)" stroke-width="2" stroke-dasharray="2 5" stroke-linecap="round" />

    <!-- Step 2: PG Request -->
    <rect x="234" y="96" width="156" height="96" rx="12" fill="var(--bv-group)" stroke="var(--bv-border-strong)" />
    <text x="312" y="128" text-anchor="middle" fill="var(--bv-ink)" font-size="12.5" font-weight="600">2. PG 승인 요청</text>
    <text x="312" y="149" text-anchor="middle" fill="var(--bv-muted)" font-size="11.5">가용 잔액과 분리 유지</text>
    <text x="312" y="167" text-anchor="middle" fill="var(--bv-muted)" font-size="11.5">외부 승인 응답 대기</text>

    <!-- Branch 1: Approved -->
    <path d="M396 120 L430 48 L462 48" fill="none" stroke="var(--bv-good)" stroke-width="2" stroke-dasharray="2 5" stroke-linecap="round" />
    <text x="444" y="38" text-anchor="middle" fill="var(--bv-good-ink)" font-size="11" font-weight="600">승인</text>
    <rect x="468" y="14" width="274" height="68" rx="12" fill="var(--bv-good-tint)" stroke="var(--bv-good-border)" />
    <text x="605" y="42" text-anchor="middle" fill="var(--bv-good-ink)" font-size="12.5" font-weight="700">예약 확정 (실제 차감 전환)</text>
    <text x="605" y="62" text-anchor="middle" fill="var(--bv-good-ink)" font-size="11.5">RESERVED → CONFIRMED · 결제 완료</text>

    <!-- Branch 2: Timeout / Unknown -->
    <line x1="396" y1="144" x2="462" y2="144" stroke="var(--bv-bad)" stroke-width="2" stroke-dasharray="2 5" stroke-linecap="round" />
    <text x="429" y="133" text-anchor="middle" fill="var(--bv-bad-ink)" font-size="11" font-weight="600">타임아웃</text>
    <rect x="468" y="102" width="274" height="84" rx="12" fill="var(--bv-bad-tint)" stroke="var(--bv-bad-border)" />
    <text x="605" y="129" text-anchor="middle" fill="var(--bv-bad-ink)" font-size="12.5" font-weight="700">예약 유지 · PG_PENDING</text>
    <text x="605" y="149" text-anchor="middle" fill="var(--bv-ink)" font-size="11.5">결과 미상 구간 동안 포인트 동결</text>
    <text x="605" y="168" text-anchor="middle" fill="var(--bv-muted)" font-size="11">PG 상태 조회 · 지연 웹훅 도착 후 확정/해제</text>

    <!-- Branch 3: Rejected / Expired -->
    <path d="M396 168 L430 240 L462 240" fill="none" stroke="var(--bv-muted)" stroke-width="2" stroke-dasharray="2 5" stroke-linecap="round" />
    <text x="444" y="258" text-anchor="middle" fill="var(--bv-muted)" font-size="11" font-weight="600">거절</text>
    <rect x="468" y="206" width="274" height="68" rx="12" fill="var(--bv-node)" stroke="var(--bv-border)" />
    <text x="605" y="234" text-anchor="middle" fill="var(--bv-ink)" font-size="12.5" font-weight="600">예약 해제 (가용 잔액 복원)</text>
    <text x="605" y="254" text-anchor="middle" fill="var(--bv-muted)" font-size="11.5">RESERVED → RELEASED · 미회수분 상계</text>
  </svg>
  <div class="bv-banner bv-banner--bad">Blocked · 미확정 결제(PG_PENDING)가 남아 있는 동안 사용자 임의 취소 및 만료 스케줄러의 예약 해제를 차단</div>
</figure>

결제 시도가 시작되면 사용할 포인트만큼을 먼저 예약 상태로 묶어 다른 결제에서 중복으로 쓰지 못하게 막는다. 이후 PG 승인이 정상 확인되면 그때 예약을 확정해 실제 차감으로 전환하고, 반대로 PG 거절이 확인되거나 미승인 주문이 만료되면 예약을 해제해 가용 잔액으로 되돌린다. 핵심은 **타임아웃이 발생했을 때**다. 결과를 모르는 동안에는 예약을 풀지 않고 그대로 유지한 채, PG 상태 조회나 뒤늦게 도착한 결과 알림 호출(웹훅, Webhook)로 최종 승인 여부가 판명된 뒤에야 확정이나 해제로 움직인다.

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

네트워크가 불안정할 때 사용자가 결제 버튼을 연타하거나 PG 콜백이 여러 번 들어오더라도 흔들리지 않도록 입구부터 멱등성도 함께 잠갔다. 결제 생성 API에는 `Idempotency-Key`를 요구하고, 포인트 예약 단계에서는 사용자 잔액 행을 비관적 락(`findByUserIdForUpdate`)으로 잠근 뒤 같은 `attemptId`로 이미 잡힌 예약이 있는지 먼저 살핀다. 같은 내용의 중복 요청이면 추가 예약 없이 조용히 통과시키고, 금액이나 상태가 어긋난 비정상 재호출이면 즉시 예외로 차단한다.

여기서 놓치기 쉬운 경계가 하나 더 있다. 타임아웃 직후 답답해진 사용자가 '주문 취소'를 누르거나 주문 만료 스케줄러가 도는 상황이다. 아직 PG 승인 여부가 확인되지도 않았는데 주문을 먼저 취소 처리하고 포인트 예약을 풀어 버리면, 뒤늦게 'PG 승인 완료'가 도착했을 때 돈은 빠져나갔는데 주문은 취소된 사고가 난다. 그래서 취소나 만료를 처리하기 전에는 반드시 미확정 결제 시도가 남아 있는지(`HasUnconfirmedCheckoutUseCase`)부터 확인해 `PG_PENDING` 상태로 막아 두고, 실제 취소나 만료가 확정된 시점에만 활성 예약을 해제하도록 순서를 강제했다.[^1]

예약 모델 덕분에 '앞으로 쓸 포인트'의 정합성은 단단해졌다. 그런데 이 예약 상태를 도입하고 나니, 반대편 기능인 **리뷰 삭제 시 보너스 포인트 회수**에서 예상치 못한 충돌 지점이 모습을 드러냈다.

## 이미 써 버린 포인트는 어디서 거둘까

서점에서는 리뷰를 작성하면 500포인트를 적립해 주고, 리뷰를 지우면 지급했던 500포인트를 다시 회수한다. 만약 잔액이 넉넉하다면 500포인트를 빼기만 하면 된다. 문제는 사용자가 그 500포인트를 이미 책 사는 데 써 버려서 현재 남은 포인트가 200포인트뿐이고, 심지어 그중 100포인트는 지금 막 진행 중인 다른 결제에 **예약**되어 있을 때다.

이 상황에서 선택할 수 있는 손쉬운 편법들은 모두 부작용이 컸다. 포인트를 이미 썼다는 이유로 리뷰 삭제 버튼 자체를 막아 버리는 것은 사용자 경험상 납득하기 어렵고, 잔액 컬럼을 `-300` 같은 음수로 그냥 깎아 버리면 나중에 여러 건의 적립과 취소가 뒤섞였을 때 어떤 리뷰 삭제 때문에 얼마가 덜 회수되었는지 정산 근거를 추적할 길이 막막해진다. 무엇보다 회수 로직이 진행 중인 결제에 묶여 있는 **예약 포인트 100원까지 침범해 깎아 버리면**, 방금 공들여 세워 둔 결제 예약 정합성이 그 자리에서 무너진다.

결국 지금 당장 없는 포인트를 억지로 빼앗으려 하기보다, **'지금 거둘 수 있는 만큼만 거두고, 못 거둔 빚은 원장에 적어 두었다가 다음에 포인트가 들어올 때 순서대로 상계한다'**는 회계적 모델이 필요했다.

## 미회수 원장에 적고 순서대로 상계하기

해법으로 기존 잔액 테이블의 음수 허용 규칙이나 과거 이력 스키마를 건드리는 대신, 아직 다 거두지 못한 회수금만 별도로 적는 미회수 원장 테이블(`point_recovery`)을 새로 두었다.

<figure class="bv-figure">
  <div class="bv-header">
    <p class="bv-title">리뷰 보너스 회수 시 예약분 보호와 미회수 원장(point_recovery) FIFO 상계</p>
    <p class="bv-subtitle">진행 중인 결제 예약분은 침범하지 않고, 부족분은 별도 원장에 기록해 이후 포인트 유입 시 순서대로 상계합니다.</p>
  </div>
  <svg class="bv-svg" viewBox="0 0 760 296" role="img" aria-label="리뷰 삭제 시 500포인트를 회수할 때 1번 결제 예약분 100포인트는 침범하지 않고 가용 잔액 100포인트만 차감한 뒤, 2번 부족분 400포인트를 point_recovery 원장에 기록하여 향후 포인트 유입 시점에 오래된 순서대로 자동 상계하는 흐름도">
    <!-- Left: Review Deleted -->
    <rect x="18" y="22" width="196" height="96" rx="12" fill="var(--bv-node)" stroke="var(--bv-border)" />
    <text x="116" y="51" text-anchor="middle" fill="var(--bv-ink)" font-size="12.5" font-weight="600">리뷰 삭제 (-500P 회수)</text>
    <text x="116" y="72" text-anchor="middle" fill="var(--bv-muted)" font-size="11.5">전체 잔액 200P 보유 중</text>
    <text x="116" y="90" text-anchor="middle" fill="var(--bv-muted)" font-size="11.5">(결제 예약 100P + 쓸 수 있는 100P)</text>

    <line x1="220" y1="70" x2="254" y2="70" stroke="var(--bv-muted)" stroke-width="2" stroke-dasharray="2 5" stroke-linecap="round" />

    <!-- Center Split: Protected (Badge 1) vs Deducted -->
    <rect x="260" y="18" width="232" height="46" rx="10" fill="var(--bv-bad-tint)" stroke="var(--bv-bad-border)" />
    <circle cx="260" cy="18" r="11" fill="var(--bv-bad)" />
    <text x="260" y="22" text-anchor="middle" fill="#ffffff" font-size="11" font-weight="700">1</text>
    <text x="380" y="38" text-anchor="middle" fill="var(--bv-bad-ink)" font-size="12" font-weight="600">결제 예약분 100P는 보호</text>
    <text x="380" y="54" text-anchor="middle" fill="var(--bv-muted)" font-size="11">진행 중인 결제가 깨지지 않게 건드리지 않음</text>

    <rect x="260" y="76" width="232" height="46" rx="10" fill="var(--bv-node)" stroke="var(--bv-border)" />
    <text x="376" y="96" text-anchor="middle" fill="var(--bv-ink)" font-size="12" font-weight="600">쓸 수 있는 100P만 먼저 차감</text>
    <text x="376" y="112" text-anchor="middle" fill="var(--bv-muted)" font-size="11">아직 못 거둔 부족분 400P 남음</text>

    <line x1="498" y1="99" x2="532" y2="99" stroke="var(--bv-good)" stroke-width="2" stroke-dasharray="2 5" stroke-linecap="round" />

    <!-- Right: Recovery Ledger (Badge 2) -->
    <rect x="538" y="22" width="204" height="96" rx="12" fill="var(--bv-good-tint)" stroke="var(--bv-good-border)" />
    <circle cx="538" cy="22" r="11" fill="var(--bv-good)" />
    <text x="538" y="26" text-anchor="middle" fill="#ffffff" font-size="11" font-weight="700">2</text>
    <text x="640" y="51" text-anchor="middle" fill="var(--bv-good-ink)" font-size="12.5" font-weight="700">미회수 원장에 400P 기록</text>
    <text x="640" y="72" text-anchor="middle" fill="var(--bv-good-ink)" font-size="11.5">잔액을 억지 음수로 만들지 않음</text>
    <text x="640" y="90" text-anchor="middle" fill="var(--bv-muted)" font-size="11">어느 리뷰의 부족분인지 근거 보존</text>

    <!-- Vertical connector to FIFO box -->
    <line x1="640" y1="124" x2="640" y2="154" stroke="var(--bv-muted)" stroke-width="2" stroke-dasharray="2 5" stroke-linecap="round" />

    <!-- Bottom Group: 4 Inflow Checkpoints -->
    <rect x="18" y="160" width="724" height="120" rx="14" fill="var(--bv-group)" stroke="var(--bv-border)" />
    <text x="36" y="186" fill="var(--bv-muted)" font-size="12" font-weight="600">이후 포인트가 들어오는 네 가지 길목마다 오래된 미회수 건부터 순서대로 자동 상계</text>

    <rect x="36" y="202" width="162" height="60" rx="10" fill="var(--bv-node)" stroke="var(--bv-border)" />
    <text x="117" y="228" text-anchor="middle" fill="var(--bv-ink)" font-size="12" font-weight="600">신규 리뷰 적립</text>
    <text x="117" y="246" text-anchor="middle" fill="var(--bv-muted)" font-size="11">들어오는 즉시 먼저 상계</text>

    <rect x="212" y="202" width="162" height="60" rx="10" fill="var(--bv-node)" stroke="var(--bv-border)" />
    <text x="293" y="228" text-anchor="middle" fill="var(--bv-ink)" font-size="12" font-weight="600">도서 구매 적립</text>
    <text x="293" y="246" text-anchor="middle" fill="var(--bv-muted)" font-size="11">들어오는 즉시 먼저 상계</text>

    <rect x="388" y="202" width="162" height="60" rx="10" fill="var(--bv-node)" stroke="var(--bv-border)" />
    <text x="469" y="228" text-anchor="middle" fill="var(--bv-ink)" font-size="12" font-weight="600">결제 취소 복원</text>
    <text x="469" y="246" text-anchor="middle" fill="var(--bv-muted)" font-size="11">돌려받은 포인트에서 상계</text>

    <rect x="564" y="202" width="162" height="60" rx="10" fill="var(--bv-good-tint)" stroke="var(--bv-good-border)" />
    <text x="645" y="228" text-anchor="middle" fill="var(--bv-good-ink)" font-size="12" font-weight="600">결제 예약 해제</text>
    <text x="645" y="246" text-anchor="middle" fill="var(--bv-good-ink)" font-size="11">풀려나는 즉시 한 호흡에 상계</text>
  </svg>
</figure>

리뷰가 삭제되면 시스템은 진행 중인 결제 예약분은 단 1원도 건드리지 않고 보호한 채(①), **순수하게 쓸 수 있는 잔액**까지만 먼저 차감한다. 가용 잔액이 100포인트뿐이었다면 100포인트만 빼고, 남은 부족분 400포인트는 `point_recovery` 원장에 미회수 잔액(`remainingAmount = 400`)으로 적어 둔다(②).

이렇게 원장에 적힌 미회수금은 이후 해당 사용자에게 **가용 포인트가 새로 생기는 모든 길목**에서 자동으로 상계된다. 새 리뷰를 쓰거나 책을 사서 포인트가 적립될 때, 기존 결제를 취소해 사용했던 포인트가 복원될 때, 그리고 앞서 본 **결제 포인트 예약이 실패·만료로 해제되어 다시 가용 잔액으로 풀려나는 순간**까지 모두 포함된다.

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

상계 순서는 항상 가장 오래전에 발생한 미회수 건부터 채워 나가는 **선입선출(FIFO)**이다. 도메인 객체(`PointRecovery`) 스스로 남은 미회수액을 넘겨 차감하지 못하도록 절대 깨지면 안 되는 규칙(불변식)을 쥐고 있고, 특히 결제 예약이 해제되는 지점(`ReleasePaymentPointsUseCase`)에서는 사용자 잔액의 비관적 락을 잡은 그 트랜잭션 안에서 예약 해제와 FIFO 미회수 상계를 연달아 실행한다.

```java
balance.release(reservation.amount());
reservation.release();
settleRecoveries.execute(balance, reservation.amount(), "RELEASE", attemptId);
```

락 안에서 해제와 상계가 한 호흡으로 끝나기 때문에, 예약이 풀리는 찰나에 사용자가 새 결제를 시도해 상계되어야 할 포인트를 먼저 채 가는 동시성 경합도 자연스럽게 차단된다. 또한 고객 문의나 정산 검수가 들어왔을 때 "어느 리뷰 삭제 건의 부족분 얼마가 어느 적립·해제 시점에 상계되었는지"를 원장 행 단위로 또렷하게 설명할 수 있게 되었다.[^2]

물론 미회수 원장에 적어 두고 다음 유입 때 갚아 나가는 구조는 어디까지나 회원이 앞으로도 서점 안에서만 쓰는 무상 보너스 포인트이기에 가능한 방식이다. 현금으로 즉시 출금할 수 있는 예치금이나 판매자 정산금처럼 한 번 빠져나가면 회수가 불가능한 자산에는 사후 상계 모델을 쓰면 안 되며, 그때는 지급 시점부터 일정 기간 인출을 묶어 두는 정산 보류 기간을 두어야 한다.

## 마치며

돌이켜보면 돈과 포인트가 얽힌 시스템을 까다롭게 만드는 것은 정상 경로의 계산식이 아니라, 결과가 아직 도착하지 않은 시간과 이미 빠져나간 뒤의 빈자리다. 타임아웃을 성급히 실패나 성공 중 하나로 우겨 넣으려 하거나, 부족한 잔액을 음수 하나로 덮어 버리려 할 때마다 시스템에는 설명할 수 없는 구멍이 생긴다.

정산과 결제를 설계할 때는 모든 요청을 그 자리에서 즉시 종결지으려는 유혹을 경계할 필요가 있다. 외부 시스템의 응답이 불확실하다면 '예약'이라는 중간 상태를 두어 판단을 유보하고, 당장 회수할 잔액이 부족하다면 '미회수 원장'을 두어 다음 유입 시점과 연결하면 된다.

결국 정합성이란 예외 상황을 억지로 없애는 기술이 아니라, 현실의 애매한 상태들을 데이터베이스 안에 정직한 이름의 상태와 원장으로 남기고 순서대로 정리해 나가는 일이다.

[^1]: 물론 PG 결과가 확정될 때까지 사용자의 포인트가 예약 상태로 묶여 있으므로, PG 장애나 지연이 길어지면 사용자가 자기 포인트를 쓰지 못하는 답답함이 생길 수 있다. 따라서 예약 상태에는 반드시 일정 시간 뒤 PG 대사를 거쳐 확정·해제를 매듭짓는 만료 정책이 한 쌍으로 따라붙어야 한다.
[^2]: 이번 작업에서는 기존 동작과의 충돌 및 롤백 위험을 낮추기 위해 결제 적립 취소 경로는 기존 규칙을 유지하고, 리뷰 삭제 보너스 회수와 가용 잔액 유입 시점의 자동 상계 경계부터 우선 분리해 적용했다.
