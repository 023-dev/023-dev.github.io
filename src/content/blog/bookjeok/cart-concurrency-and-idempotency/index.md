---
visible: true
title: "결제한 책이 남고, 한 번 눌렀는데 3개 담기는 장바구니: 낙관적 락 재시도와 Idempotency-Key 설계기"
description: "장바구니의 두 가지 정합성 문제—결제 후처리 차감 시 @Version 충돌 잔류와 네트워크 불안정으로 인한 중복 담기—를 새 트랜잭션 3회 즉시 재시도와 MySQL Idempotency-Key(ID 단위 만료 삭제)로 해결한 기록입니다."
heroImage: "./thumbnail.png"
date: 2026-12-09 13:05:49
tags:
  - 장바구니
  - 동시성
  - 낙관적락
  - 멱등성
  - MySQL
  - InnoDB
---

결제를 마쳤는데 방금 산 책이 장바구니에 그대로 남아 있거나, 담기 버튼을 한 번만 눌렀는데 같은 책이 세 권씩 담겨 있다면 사용자는 바로 서비스의 신뢰를 잃습니다. 두 문제 모두 평소 로컬 테스트에서는 거의 보이지 않지만, 동시 요청과 불안정한 네트워크가 겹치는 순간 조용히 드러납니다.

이 글에서는 장바구니의 두 가지 정합성 결함을 하나의 버전·멱등성 모델로 풀어낸 과정을 정리합니다. 결제 후처리 차감에는 새 트랜잭션 기반 **최대 3회 즉시 재시도**를 도입해 동시 쓰기에도 구매 상품이 빠지게 했고, 장바구니 담기에는 **`Idempotency-Key`를 담기와 같은 MySQL 트랜잭션에 저장**하고 만료 키를 **ID 단위로 삭제**해 InnoDB 갭 락 없이 중복 담기를 차단했습니다.

---

## 같은 장바구니 버전 검사 아래 숨어 있던 두 가지 구멍

장바구니(`carts`)는 행 단위로 `version` 컬럼을 두고, 담기·수량 변경·삭제 등 모든 쓰기 경로가 이 버전을 먼저 올립니다.

```sql
UPDATE carts
SET version = version + 1
WHERE id = ? AND version = ? AND deleted_at IS NULL
```

처음 읽은 버전이 그사이 바뀌었으면 갱신된 행이 0건이 되어 `OptimisticLockingFailureException`이 발생하고, 사용자 요청에는 `409 CONCURRENT_CHANGE`로 거절합니다.

그런데 동시성 점검을 해 보니 이 버전 검사만으로 해결되지 않거나, 오히려 버전 검사 때문에 발생하는 두 가지 문제가 드러났습니다.

1. **결제 후처리 차감 누락**: 결제가 끝나면 비동기 후처리(`PostProcessPaymentUseCase`)가 구매한 상품을 장바구니에서 뺍니다. 그런데 그 순간 사용자가 다른 책 B를 담으면 **장바구니 단위 버전이 충돌**해 후처리가 단 1회 시도 만에 실패하고 로그만 남긴 채 끝납니다. 사용자는 이미 산 책 A를 장바구니에서 다시 보게 됩니다.
2. **네트워크 끊김 시 중복 담기**: 장바구니 담기는 기존 수량에 요청 수량을 더하는(`+N`) 비멱등 연산입니다. 서버가 담기를 커밋한 직후 응답 연결이 끊기자, 화면은 요청을 1번만 보냈는데도 **서버에는 같은 요청이 2~4번 도착**했습니다(로컬 HTTP/1.1 프록시 재현). 버전 검사는 **동시에** 겹친 요청만 막을 뿐, 앞선 요청이 커밋된 뒤 도착한 재전송은 최신 버전을 읽고 정상 담기로 또 처리해 버립니다.

---

## 결제 후 장바구니 차감의 버전 충돌 즉시 재시도

### 같은 버전 충돌인데 왜 사용자 요청과 후처리를 다르게 다룰까

충돌 시 처리 방식은 **누가 다시 시도할 수 있는지**에 따라 달라집니다.

- **사용자 요청**: `409 CONCURRENT_CHANGE`를 받은 클라이언트가 장바구니를 다시 조회하고 사용자가 재결정할 수 있습니다.
- **결제 후처리**: 비동기로 실행되므로 실패해도 사용자가 알 수 없고, 다시 눌러 줄 사람도 없습니다. 게다가 "활성 상태인 구매 상품 항목 삭제"는 여러 번 실행해도 결과가 같은 **멱등한 작업**입니다.

### 백오프 없는 새 트랜잭션 최대 3회 즉시 재시도

장바구니 도메인 안에 `DeletePurchasedCartItemsUseCase`를 두고, 결제 쪽(`PostProcessPaymentUseCase`)은 장바구니의 버전 충돌이나 재시도 정책을 알지 못하도록 경계를 나눴습니다.

```java
// src/main/java/com/book/core/cart/application/usecase/DeletePurchasedCartItemsUseCase.java (PR #623)
public void execute(final Long userId, final Collection<Long> productIds) {
    for (int attempt = 1;; attempt++) {
        try {
            deleteCartItemsByProductsUseCase.execute(userId, productIds);
            return;
        } catch (final OptimisticLockingFailureException conflict) {
            if (attempt == MAX_ATTEMPTS) {
                throw conflict;
            }
        }
    }
}
```

- **시도마다 새 트랜잭션**: 반복문 메서드에는 `@Transactional`을 붙이지 않고, 실제 삭제를 담당하는 `DeleteCartItemsByProductsUseCase`의 `@Transactional`을 호출합니다. 충돌한 시도는 깔끔하게 롤백되고 다음 시도는 최신 버전을 읽습니다.
- **지수 백오프 없이 즉시 재시도**: 낙관적 락 버전 충돌은 **상대 트랜잭션이 이미 커밋을 마친 뒤에야** 드러납니다. 잠금이 풀리기를 기다릴 이유가 없으므로 즉시 재시도하면 바로 새 버전으로 성공합니다.
- **버전 충돌만 재시도**: 다른 예외는 재시도하지 않고 즉시 전파하며, 결제·주문 조회도 최초 1회만 실행합니다.

### MySQL 동시 쓰기 통합 테스트 검증

우연한 타이밍에 의존하지 않고, Testcontainers MySQL에서 사용자 쓰기가 장바구니 행 잠금을 잡은 상태에서 결제 후처리의 `UPDATE carts`가 대기하는 것을 MySQL 프로세스 목록으로 확인한 뒤 커밋시켜 충돌을 100% 재현했습니다(`PurchasedCartItemsDeletionIntegrationTest`).

| 시나리오 | 최대 1번 시도 (수정 전) | 최대 3번 시도 (수정 후) |
| --- | --- | --- |
| 동시 변경 없음 | 성공 | 성공 |
| 후처리 중 같은 상품 수량 변경 | **실패 (구매 상품 잔류)** | **성공** |
| 후처리 중 다른 상품 담기 | **실패 (구매 상품 잔류)** | **성공** |

---

## `Idempotency-Key`로 중복 담기 차단과 InnoDB 갭 락 회피

### 왜 Redis가 아니라 MySQL에 키를 저장했는가

클라이언트가 담기 시도에 고유한 `Idempotency-Key` 헤더를 붙여 보내도록 하고(선택 헤더, 무중단 배포 호환), 키를 어디에 저장할지 4가지 안을 비교했습니다.

| 방식 | 판단 |
| --- | --- |
| **MySQL 테이블 (`cart_add_requests`)** | **채택**. 담기와 **한 트랜잭션으로 묶어** 커밋·롤백 원자성을 보장 |
| Redis | TTL 만료는 편하지만 DB 커밋과 Redis 완료 기록 사이에 서버가 죽으면 중복 담기 발생 |
| `carts`에 마지막 키 1개만 저장 | 상품 A 응답 유실 → 상품 B 담기 → 상품 A 재전송 시 앞선 키를 잊어 중복 담김 |
| 컨트롤러 AOP 공통 처리 | UseCase 트랜잭션 밖에서 실행되어 Redis와 동일한 불일치 위험 |

MySQL을 선택한 이유는 키를 오래 보관하기 위해서가 아니라, **키와 장바구니 중 하나만 저장되는 불일치 상태를 없애기 위해서**입니다. 이후 결제·취소·장바구니에 흩어져 있던 키 형식 검증 정규식도 공통 어노테이션 `@IdempotencyKey`로 통합했습니다.

### 버전을 올린 직후, 재고 검사 전에 키 확인

`AddCartItemUseCase`는 장바구니 버전을 먼저 올린 뒤, 재고·수량·30개 한도 검사보다 먼저 키를 확인합니다.

```java
// src/main/java/com/book/core/cart/application/usecase/AddCartItemUseCase.java (PR #633)
@Transactional
public void execute(final AddCartItemCommand command) {
    final Cart cart = cartRepository.findByUserIdForChange(command.userId())...; // 버전 선점

    if (command.requestKey() != null && !registerIfNew(cart.id(), command)) {
        return; // 이미 처리한 요청은 200 반환
    }
    // 수량 · 재고 · 30개 한도 검사 후 담기
}
```

| 상황 | 서버 응답 및 동작 |
| --- | --- |
| 새 키 | 상품을 담고 `cart_add_requests`에 키를 같은 트랜잭션으로 저장 |
| 이미 처리된 키 + 같은 상품·수량 | 재고가 그사이 떨어졌더라도 다시 담지 않고 `200` 반환 |
| 이미 처리된 키 + 다른 상품 또는 수량 | `409 IDEMPOTENCY_CONFLICT` |
| 같은 키가 동시에 도착해 버전 충돌 | 하나만 반영, 나머지는 `409 CONCURRENT_CHANGE` (같은 키로 재전송하면 `200`) |
| 재고 부족 등 비즈니스 오류로 실패 | 트랜잭션과 함께 키도 롤백되어 같은 키로 재시도 가능 |

### 만료 키 범위 삭제가 만든 InnoDB 갭 락과 ID 단위 삭제 해결

키가 무한히 쌓이지 않도록 새 키를 저장할 때 같은 장바구니의 24시간 지난 키를 정리합니다. 처음에는 단순한 범위 삭제 쿼리를 떠올렸습니다.

```sql
DELETE FROM cart_add_requests WHERE cart_id = ? AND created_at < ?
```

그런데 실제 MySQL 테스트에서 이 쿼리를 돌려 보니, **지울 만료 키가 0건인데도 다른 회원의 장바구니 키 `INSERT`가 대기하며 막히는 현상**이 발생했습니다. InnoDB의 기본 격리 수준(`REPEATABLE READ`)에서 범위 조건 `DELETE`가 인덱스의 빈 구간(Gap)까지 잠가 버리기 때문입니다.

이를 해결하기 위해 **잠금 없이 만료 대상을 먼저 조회한 뒤, 조회된 행만 PK(ID) 단위로 삭제**하도록 바꿨습니다(Spring Data 파생 삭제 메서드 `deleteByCartIdAndCreatedAtBefore`). 지울 키가 없으면 일반 `SELECT`만 수행하고 끝나므로 다른 장바구니의 동시 담기를 전혀 막지 않습니다.

### 응답 끊김 프록시 실측: 키 없음 3개 vs 키 있음 1개

로컬에서 BE와 FE `main`을 연결하고, 담기가 DB에 저장된 직후 응답 연결을 강제로 끊는 프록시를 끼워 수량 변화를 비교했습니다.

<figure class="bv-figure">
  <div class="bv-header">
    <p class="bv-title">응답 연결 끊김 시 장바구니 중복 담기 실측 비교</p>
    <p class="bv-subtitle">로컬 HTTP/1.1 응답 단절 프록시 환경에서 Idempotency-Key 유무에 따른 DB 수량 변화</p>
  </div>
  <svg class="bv-svg" viewBox="0 0 760 284" role="img" aria-label="Idempotency-Key가 없으면 응답 끊김과 재클릭으로 3번 중복 담겨 수량이 4에서 7로 증가하지만, 키를 같은 트랜잭션에 저장하면 5번 중복 도착해도 수량이 1에서 2로 정확히 1개만 증가하는 비교 다이어그램">
    <!-- Bad case: No Key -->
    <rect x="16" y="12" width="728" height="118" rx="14" fill="var(--bv-bad-tint)" stroke="var(--bv-bad-border)" />
    <rect x="32" y="26" width="118" height="24" rx="12" fill="var(--bv-bad)" />
    <text x="91" y="42" text-anchor="middle" fill="#ffffff" font-size="11.5" font-weight="600">Don't · 키 없음</text>
    <text x="162" y="42" fill="var(--bv-bad-ink)" font-size="12.5" font-weight="500">커밋 후 응답 유실 → 재전송마다 최신 버전을 읽어 +1 누적</text>

    <rect x="32" y="64" width="190" height="50" rx="10" fill="var(--bv-node)" stroke="var(--bv-border)" />
    <text x="127" y="85" text-anchor="middle" fill="var(--bv-ink)" font-size="12.5" font-weight="600">응답 끊김 (2회) + 재클릭 (1회)</text>
    <text x="127" y="103" text-anchor="middle" fill="var(--bv-muted)" font-size="11.5">총 3회 동일 담기 요청 도착</text>

    <line x1="228" y1="89" x2="278" y2="89" stroke="var(--bv-bad)" stroke-width="2" stroke-dasharray="2 5" stroke-linecap="round" />

    <rect x="284" y="64" width="212" height="50" rx="10" fill="var(--bv-node)" stroke="var(--bv-bad-border)" />
    <text x="390" y="85" text-anchor="middle" fill="var(--bv-bad-ink)" font-size="12.5" font-weight="600">매번 신규 담기로 커밋</text>
    <text x="390" y="103" text-anchor="middle" fill="var(--bv-muted)" font-size="11.5">@Version은 동시 충돌만 감지</text>

    <line x1="502" y1="89" x2="552" y2="89" stroke="var(--bv-bad)" stroke-width="2" stroke-dasharray="2 5" stroke-linecap="round" />

    <rect x="558" y="64" width="170" height="50" rx="10" fill="var(--bv-node)" stroke="var(--bv-bad-border)" />
    <text x="643" y="85" text-anchor="middle" fill="var(--bv-bad-ink)" font-size="13" font-weight="700">DB 수량 4 → 7</text>
    <text x="643" y="103" text-anchor="middle" fill="var(--bv-bad-ink)" font-size="11.5">+3 중복 누적 발생</text>

    <!-- Good case: With Idempotency-Key -->
    <rect x="16" y="148" width="728" height="122" rx="14" fill="var(--bv-group)" stroke="var(--bv-border)" />
    <rect x="32" y="162" width="176" height="24" rx="12" fill="var(--bv-good-tint)" stroke="var(--bv-good-border)" />
    <text x="120" y="178" text-anchor="middle" fill="var(--bv-good-ink)" font-size="11.5" font-weight="600">Do · MySQL Idempotency-Key</text>
    <text x="220" y="178" fill="var(--bv-muted)" font-size="12.5" font-weight="500">담기와 동일 트랜잭션에 키 저장 → 재전송은 즉시 200 반환</text>

    <rect x="32" y="200" width="190" height="52" rx="10" fill="var(--bv-node)" stroke="var(--bv-border)" />
    <text x="127" y="221" text-anchor="middle" fill="var(--bv-ink)" font-size="12.5" font-weight="600">응답 끊김 (4회) + 재클릭 (1회)</text>
    <text x="127" y="239" text-anchor="middle" fill="var(--bv-muted)" font-size="11.5">총 5회 같은 키로 중복 도착</text>

    <line x1="228" y1="226" x2="278" y2="226" stroke="var(--bv-muted)" stroke-width="2" stroke-dasharray="2 5" stroke-linecap="round" />

    <rect x="284" y="200" width="212" height="52" rx="10" fill="var(--bv-node)" stroke="var(--bv-border)" />
    <text x="390" y="221" text-anchor="middle" fill="var(--bv-ink)" font-size="12.5" font-weight="600">cart_add_requests 키 선확인</text>
    <text x="390" y="239" text-anchor="middle" fill="var(--bv-muted)" font-size="11.5">중복 요청은 쓰기 없이 200 반환</text>

    <line x1="502" y1="226" x2="552" y2="226" stroke="var(--bv-muted)" stroke-width="2" stroke-dasharray="2 5" stroke-linecap="round" />

    <rect x="558" y="200" width="170" height="52" rx="10" fill="var(--bv-good-tint)" stroke="var(--bv-good-border)" />
    <text x="643" y="221" text-anchor="middle" fill="var(--bv-good-ink)" font-size="13" font-weight="700">DB 수량 1 → 2</text>
    <text x="643" y="239" text-anchor="middle" fill="var(--bv-good-ink)" font-size="11.5">정확히 +1만 반영</text>
  </svg>
  <div class="bv-banner bv-banner--good">만료 키 정리도 범위 DELETE 대신 PK(ID) 단위 삭제로 전환해 InnoDB 갭 락 차단</div>
</figure>

| 조건 | 동작 순서 | 서버에 도착한 요청 | DB 장바구니 수량 |
| --- | --- | --- | --- |
| **키 있음** | 정상 담기(1) → 응답 끊김(같은 키 4번 도착) → 사용자 재클릭(같은 키 1번) | 총 5번 중복 도착 | 1 → **2** (정확히 +1) |
| **키 없음** | 담기 저장 후 응답 끊김(2번 도착) → 사용자 재클릭(1번) | 총 3번 중복 도착 | 4 → **7** (+3 중복 누적) |

프론트엔드도 `CONCURRENT_CHANGE`·네트워크 오류·5xx에서는 같은 키를 유지하고, 성공하거나 사용자가 장바구니 화면을 새로 불러오면 보관한 키를 버려 의도적인 추가 담기가 막히지 않도록 맞췄습니다.

---

## 측정 한계와 트레이드오프

- **운영 빈도 미확인**: 결제 후처리 충돌과 HTTP/1.1 응답 끊김 재전송 모두 운영 장애 제보가 아니라 동시성·네트워크 점검 과정에서 재현해 선제적으로 막은 건입니다. 실제 운영 트래픽에서의 발생 빈도는 측정하지 않았습니다.
- **3회 초과 충돌과 서버 강제 종료**: 결제 후처리가 3회 연속 충돌하거나 후처리 도중 서버가 종료되면 구매 상품이 장바구니에 남을 수 있습니다. 현재는 `[PAYMENT] 결제 후처리에 실패했습니다` 로그로 관측하고, 반복 발생 시 실패 저장·재처리 큐로 확장할 기준을 뒀습니다.
- **FE 메모리 보관과 24시간 보관 윈도우**: 프론트엔드가 키를 메모리에만 보관하므로 페이지를 새로고침한 뒤 다시 누르면 새 키가 발급됩니다. 또한 24시간이 지나 만료된 뒤 도착한 재전송은 막지 못하며, 다시 담지 않는 장바구니의 마지막 키는 테이블에 남습니다(테이블 증가 시 배치 정리 예정).
- **CI 외 로컬 실행 필요**: `mysql-migration` 태그 통합 테스트(`PurchasedCartItemsDeletionIntegrationTest`, `CartAddIdempotencyIntegrationTest`, `CartWriterConcurrencyIntegrationTest`)는 기본 CI에 포함되지 않아 장바구니 영속성 수정 시 로컬에서 직접 실행해야 합니다.

---

## 실무 적용 체크리스트

- [ ] 낙관적 락 충돌 시, "사용자가 다시 시도할 수 있는 요청(409)"과 "서버가 대신 재시도해야 하는 비동기 후처리(새 트랜잭션 재시도)"를 구분했는가?
- [ ] 수량 누적(`+N`) 같은 비멱등 API에 `Idempotency-Key`를 붙일 때, 키 저장과 비즈니스 변경이 같은 DB 트랜잭션으로 묶여 있는가?
- [ ] `REPEATABLE READ` 환경의 MySQL에서 만료 데이터 정리용 범위 `DELETE`가 다른 사용자의 `INSERT`를 갭 락으로 막지 않는지 실제 MySQL 테스트로 확인했는가?
- [ ] 클라이언트가 어떤 에러(네트워크 오류·5xx·`CONCURRENT_CHANGE`)에서 같은 키를 재사용하고, 언제(성공·목록 재조회) 키를 폐기할지 정책을 합의했는가?

---

## 마치며

돌이켜보면 동시성과 멱등성 설계는 교차로에 신호등을 놓는 일과 비슷합니다. 차가 한 대씩만 지나갈 때는 규칙이 없어도 사고가 나지 않지만, 두 방향에서 동시에 들어오거나 신호가 끊긴 순간 충돌은 예외 없이 발생합니다. 낙관적 락 하나만으로는 "이미 커밋된 뒤 다시 도착한 요청"과 "사용자가 없는 비동기 후처리의 충돌"을 모두 막을 수 없었습니다.

쓰기 API를 설계할 때마다 "이 요청이 동시에 두 번 들어오면 어떻게 되는가, 응답이 끊겨 같은 요청이 다시 오면 어떻게 되는가, 실패했을 때 누가 다시 시도할 수 있는가"라는 세 가지 질문부터 던져 보면 빈틈이 훨씬 빨리 보입니다. 결국 정합성은 더 비싼 도구를 고르는 문제가 아니라, 트랜잭션 경계와 실패 시나리오를 끝까지 따라가 보는 집요함에서 결정됩니다.

버전 충돌 재시도와 MySQL 기반 `Idempotency-Key`, 그리고 InnoDB 갭 락을 피하는 ID 단위 삭제까지 정리하고 나서야 장바구니 쓰기 경로를 안심하고 맡길 수 있게 되었습니다. 장바구니나 주문처럼 작은 수량 오차도 치명적인 도메인을 다루는 분들께 이 기록이 작은 참고가 되길 바랍니다.

| 단계 | 핵심 문제 | 해결 전략 | 검증 결과 | 관련 PR (머지일) |
| --- | --- | --- | --- | --- |
| 결제 후 장바구니 차감 동시성 | 장바구니 단위 `@Version` 충돌 시 비동기 후처리가 1회 실패 후 종료 → 구매 상품 잔류 | `DeletePurchasedCartItemsUseCase`에서 버전 충돌만 새 트랜잭션으로 **최대 3회 즉시 재시도** | MySQL 동시 쓰기 테스트 3건(시도 1회 시 2건 실패 → 3회 시 전부 성공) + 기존 17건 통과 | #623, #629, #631 (2026-12-08) |
| 장바구니 중복 담기 방지 | 응답 유실 시 브라우저 자동 재전송·사용자 재클릭으로 수량 누적 (`+1` 연산은 비멱등) | `Idempotency-Key` + `cart_add_requests` 동일 트랜잭션 저장 + 만료 키 ID 단위 삭제 + 공통 `@IdempotencyKey` | 로컬 프록시 실측(응답 끊김 시 키 없음 **3개** → 키 있음 **1개**), MySQL 통합 테스트 7건 통과 | #633, #635, #637 (2026-12-09) |
