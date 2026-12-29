---
visible: true
title: "낙관적 락만으로는 장바구니를 지킬 수 없다"
description: "결제했는데 장바구니에 책이 남고, 한 번 눌렀는데 세 권이 담기는 두 구멍은 왜 버전 검사 하나로는 막히지 않았을까."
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

방금 결제를 마쳤는데 산 책이 장바구니에 그대로 남아 있거나, 지하철 안에서 담기 버튼을 딱 한 번 눌렀을 뿐인데 같은 책이 세 권씩 담겨 있다면 어떨까? 돈이 당장 잘못 빠져나간 것은 아니더라도 사용자는 이 서비스가 내 주문을 제대로 처리하고 있는지 단번에 의심하게 된다.

얄궂게도 이런 종류의 버그는 개발자가 로컬 환경에서 혼자 버튼을 눌러 볼 때는 절대 모습을 드러내지 않는다. 두 개의 요청이 아슬아슬하게 겹치거나, 서버가 DB 커밋을 마친 바로 그 찰나에 응답 네트워크가 끊어질 때만 조용히 나타난다.

더 흥미로운 사실은 우리 장바구니 테이블(`carts`)에 이미 동시성을 제어하기 위한 낙관적 락(`version`)이 걸려 있었다는 점이다. 동시성 문제를 막으려고 넣어 둔 버전 검사가 왜 한쪽에서는 정상적인 결제 차감을 실패하게 만들고, 다른 한쪽에서는 중복 담기를 전혀 막지 못했을까?

## 버전 검사가 놓친 두 가지 구멍

장바구니의 모든 쓰기 경로—상품 담기, 수량 변경, 삭제—는 작업에 들어가기 전에 먼저 해당 장바구니 행의 `version`을 1 올리는 쿼리부터 실행한다.

```sql
UPDATE carts
SET version = version + 1
WHERE id = ? AND version = ? AND deleted_at IS NULL
```

내가 처음 읽었던 버전이 그사이 다른 요청에 의해 바뀌었다면 갱신된 행이 0건이 되어 `OptimisticLockingFailureException`이 발생하고, 서버는 `409 CONCURRENT_CHANGE`를 돌려준다. 얼핏 빈틈없어 보이는 이 규칙을 실제 시나리오에 대입해 보니 정반대 방향의 구멍 두 개가 드러났다.

첫 번째 구멍은 **버전 검사가 너무 성실해서** 생겼다. 결제가 승인되면 비동기 후처리 작업(`PostProcessPaymentUseCase`)이 방금 구매한 책 A를 장바구니에서 지운다. 그런데 결제가 끝난 직후 사용자가 장바구니에 다른 책 B를 담으면 어떻게 될까? 장바구니 전체가 하나의 버전을 공유하기 때문에, 책 B 담기가 버전을 올리는 순간 비동기 후처리의 책 A 삭제는 버전 충돌을 맞고 실패한다. 한 번 실패한 후처리는 경고 로그 한 줄만 남긴 채 끝나 버렸고, 사용자는 이미 결제한 책 A를 장바구니에서 다시 마주하게 됐다.

두 번째 구멍은 **버전 검사가 시간차를 둔 재전송을 구분하지 못해서** 생겼다. 장바구니 담기는 수량을 덮어쓰는 연산이 아니라 호출할 때마다 기존 수량에 요청 수량을 계속 더하는(`+N`) 비멱등 연산(같은 요청을 여러 번 보내면 결과가 그때마다 달라지는 연산)이다. 로컬에서 커밋 직후 응답 연결을 강제로 끊는 HTTP/1.1 프록시를 끼워 실험해 보니, 화면에서는 버튼을 한 번만 눌렀는데도 네트워크 재전송이 겹치며 서버에 똑같은 요청이 두세 번씩 도착했다.

> 낙관적 락은 동시에 겹친 쓰기만 감지할 뿐, 이미 커밋된 뒤 다시 도착한 요청이 같은 의도였는지는 기억하지 못한다.

앞선 요청이 이미 커밋을 마치고 버전을 2로 올려 두었다면, 0.1초 뒤에 도착한 재전송 요청은 아무 충돌 없이 버전 2를 읽고 버전을 3으로 올리며 책을 한 권 더 담아 버린다. 결국 두 문제를 제대로 풀려면 '충돌했을 때 누가 다시 시도할 것인가'와 '이미 처리한 요청임을 어디에 기억할 것인가'를 각각 다루어야 했다.

## 다시 눌러 줄 사람이 없는 작업

먼저 결제 후 장바구니 차감부터 살펴보자. 똑같은 버전 충돌인데 왜 일반 사용자 요청에는 `409` 에러를 돌려주고, 결제 후처리는 서버가 직접 재시도해야 할까? 기준은 단순하다. **실패했을 때 다시 시도할 주체가 누구인가**다.

사용자가 화면에서 수량을 바꾸다 `409`를 받으면 클라이언트가 최신 장바구니를 다시 불러오고 사용자가 눈으로 확인한 뒤 결정하면 된다. 반면 비동기로 도는 결제 후처리는 실패해도 사용자 화면에 아무 알림이 뜨지 않고, 대신 버튼을 다시 눌러 줄 사람도 없다. 게다가 '방금 구매한 상품이 아직 장바구니에 남아 있다면 지운다'는 작업은 몇 번을 반복 실행해도 결과가 한 번 실행한 것과 똑같은 멱등 연산이므로 서버가 스스로 재시도하기에 가장 이상적인 조건이다.

```java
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

코드는 짧지만 두 가지 의도적인 선택이 들어 있다. 첫째로 재시도 루프를 도는 바깥 메서드에는 `@Transactional`을 붙이지 않았다. 실제 삭제를 수행하는 안쪽 유스케이스에만 트랜잭션을 걸어 두어야 충돌이 난 시도가 깔끔하게 롤백되고, 다음 시도가 새로운 트랜잭션에서 최신 `version`을 읽어 올 수 있기 때문이다. 또한 이 재시도 유스케이스를 결제 도메인이 아닌 장바구니 도메인 안에 두어, 결제 쪽이 장바구니의 내부 동시성 전략을 알 필요가 없도록 경계를 나눴다.

둘째로 흔히 재시도 로직에 습관처럼 넣는 지수 백오프(대기 시간)를 두지 않았다. 비관적 락이나 외부 API 한도 초과라면 잠금이 풀릴 때까지 잠시 기다리는 것이 맞지만, 낙관적 락 충돌이 감지되었다는 것은 **경합하던 상대 트랜잭션이 이미 커밋을 끝냈다는 뜻**이다. 기다릴 이유 없이 즉시 새 트랜잭션으로 재시도하는 편이 가장 빠르다.[^1] 물론 한 사용자가 같은 순간에 네 번 이상 연속으로 장바구니를 고쳐 3회 재시도를 모두 소진하거나 서버가 그 찰나에 죽으면 여전히 상품이 남을 수 있다. 다만 발생 확률이 극히 낮은 시나리오를 위해 처음부터 무거운 영속 재처리 큐를 얹기보다, 경고 로그로 실제 발생 빈도를 먼저 관측하고 필요할 때 확장하는 쪽을 택했다.

이렇게 비동기 차감의 충돌 구멍은 메웠다. 이제 반대쪽 구멍인 '네트워크가 끊겼을 때 같은 책이 세 권씩 담기는 문제'로 넘어갈 차례다.

## Redis 대신 같은 트랜잭션에 적기

비멱등 API의 중복 실행을 막는 정석은 클라이언트가 클릭 한 번(하나의 의도)마다 고유한 `Idempotency-Key` 헤더를 만들어 보내고, 서버가 이미 처리한 키라면 쓰기를 건너뛰고 성공(`200`)을 돌려주는 것이다. 여기서 진짜 설계 고민은 **그 키를 어디에 저장할 것인가**에서 시작된다.

유효기간(TTL)이 있는 키 저장소라고 하면 자연스레 Redis부터 떠오른다. 하지만 장바구니 데이터는 MySQL에 있는데 멱등 키만 Redis에 따로 두면 두 저장소 사이에 틈이 벌어진다. MySQL에 상품을 담고 커밋한 직후, Redis에 '처리 완료'를 기록하기 바로 직전에 서버가 죽거나 네트워크가 튀면 어떻게 될까? 뒤이어 도착한 재전송 요청은 Redis에서 키를 찾지 못해 또다시 책을 담는다. 컨트롤러 앞단의 AOP에서 트랜잭션 바깥으로 키를 검사하는 방식도 똑같은 불일치 위험을 안고 있고, `carts` 행에 마지막 키 1개만 적어 두는 방식은 '책 A 응답 유실 → 책 B 담기 → 책 A 지연 재전송' 순서로 요청이 섞이면 앞선 키를 덮어써 버린다.

결국 우리가 선택한 곳은 MySQL 테이블(`cart_add_requests`)이었다. 키를 영구 보관하고 싶어서가 아니라, **상품을 장바구니에 담는 작업과 멱등 키를 기록하는 작업을 단 하나의 DB 트랜잭션으로 묶기 위해서**였다. 둘이 한 트랜잭션에 묶이면 함께 커밋되거나 함께 롤백되므로 '책은 담겼는데 키만 없는' 어정쩡한 상태가 원천적으로 사라진다. 다만 이 단순한 단일 트랜잭션 결합은 장바구니 담기처럼 '우리 DB에 쓰는 작업이 곧 전체 결과인 API'일 때만 유효하다. 카드사 승인이나 외부 문자 발송처럼 DB 바깥의 호출이 끼어 있는 작업이라면, 외부 요청을 보내기 전에 키를 먼저 선점 상태로 커밋해 두는 2단계 구조가 필요하므로 이 방식을 그대로 가져다 쓰면 안 된다.

```java
@Transactional
public void execute(final AddCartItemCommand command) {
    final Cart cart = cartRepository.findByUserIdForChange(command.userId())
        .orElseThrow(CartNotFoundException::new); // 장바구니 버전 선점

    if (command.requestKey() != null && !registerIfNew(cart.id(), command)) {
        return; // 이미 처리된 동일 요청은 재고·한도 검사 없이 즉시 200 반환
    }
    // 수량 · 재고 · 30종 한도 검사 후 상품 담기
}
```

키를 검사하는 위치도 중요하다. 장바구니 버전을 먼저 선점한 직후, 그리고 재고나 장바구니 30종 한도를 검사하기 **전**에 키를 먼저 확인한다. 만약 첫 번째 요청이 마지막 남은 재고 1개를 담아 커밋했는데 응답만 끊겼다면, 뒤이어 도착한 재전송 요청에 '재고 부족' 에러를 띄워서는 안 되기 때문이다. 같은 키와 같은 상품·수량이라면 재고가 0이 되었더라도 이미 성공한 요청으로 인정해 조용히 `200`을 내려주고, 반대로 재고 부족 등 비즈니스 예외로 첫 시도 자체가 실패했을 때는 트랜잭션과 함께 키 기록도 롤백되어 같은 키로 안전하게 재시도할 수 있다. (다른 상품이나 다른 수량에 같은 키를 재사용하면 `409 IDEMPOTENCY_CONFLICT`로 거절한다.)

여기까지 구현하고 만료된 키를 정리하는 쿼리 한 줄을 추가했을 때만 해도 모든 퍼즐이 맞춰진 줄 알았다. 실제 MySQL 동시성 테스트를 돌려 보기 전까지는 말이다.

## 지울 행이 0건인데 왜 멈춰 섰을까

MySQL에는 Redis처럼 자동 TTL 삭제가 없으니 테이블이 무한히 불어나지 않도록 새 키를 넣을 때 같은 장바구니에서 24시간이 지난 오래된 키를 함께 지워 주기로 했다. 처음 떠올린 쿼리는 누구라도 흔히 작성할 법한 단순한 범위 조건 `DELETE`였다.

```sql
DELETE FROM cart_add_requests WHERE cart_id = ? AND created_at < ?
```

언뜻 보면 지극히 평범한 쿼리다. 특히 방금 장바구니를 만든 회원이라면 만료된 키가 0건일 테니 아무 일도 하지 않고 즉시 넘어갈 것처럼 보인다. 그런데 실제 MySQL에서 여러 회원이 동시에 장바구니 담기를 실행하는 통합 테스트를 돌리자 기묘한 현상이 벌어졌다. **지울 만료 키가 단 한 건도 없는데, 한 회원의 만료 정리 쿼리가 다른 회원의 새로운 키 `INSERT`를 잠금 대기로 붙잡아 멈춰 세운 것**이다.

범인은 InnoDB의 기본 격리 수준(`REPEATABLE READ`)이 동작하는 방식이었다. 범위 조건(`created_at < ?`)이 섞인 `DELETE`를 실행하면 InnoDB는 실제 삭제할 행이 없더라도 조건이 걸친 인덱스의 빈 구간(Gap)과 인접 구간에 갭 락(Gap Lock / Next-Key Lock)을 걸어 다른 트랜잭션의 삽입을 막는다. 쓰레기를 치우려고 넣은 한 줄짜리 청소 쿼리가 멀쩡한 동시 담기 성능을 갉아먹고 있었던 셈이다.

원인을 확인한 뒤 해법은 명쾌했다. 범위 조건으로 곧장 `DELETE`를 날리는 대신, **잠금 없는 일반 `SELECT`로 만료된 키의 ID 목록을 먼저 조회하고, 조회된 행이 있을 때만 기본키(PK) 단위로 정확히 집어서 삭제**하도록 바꿨다.

<figure class="bv-figure">
  <div class="bv-header">
    <p class="bv-title">만료된 멱등 키 정리 쿼리: 범위 DELETE와 PK 단위 삭제의 잠금 비교</p>
    <p class="bv-subtitle">지울 행이 0건일 때도 빈 인덱스 구간을 잠그던 쿼리를 잠금 없는 조회 후 단건 삭제로 바꿉니다.</p>
  </div>
  <svg class="bv-svg" viewBox="0 0 760 272" role="img" aria-label="AS-IS 범위 조건 DELETE는 삭제할 행이 0건이어도 인덱스 빈 구간에 갭 락을 걸어 다른 회원의 INSERT를 대기시키지만, TO-BE는 잠금 없는 SELECT 후 조회된 PK만 삭제해 이웃 회원의 담기를 전혀 막지 않는 비교 도식">
    <!-- AS-IS Card -->
    <rect x="16" y="12" width="352" height="248" rx="14" fill="var(--bv-group)" stroke="var(--bv-border)" />
    <rect x="32" y="28" width="58" height="22" rx="6" fill="var(--bv-bad-tint)" stroke="var(--bv-bad-border)" />
    <text x="61" y="43" text-anchor="middle" fill="var(--bv-bad-ink)" font-size="11" font-weight="700">AS-IS</text>
    <text x="100" y="44" fill="var(--bv-ink)" font-size="13" font-weight="700">범위 조건(created_at &lt; ?) 바로 삭제</text>

    <rect x="36" y="68" width="312" height="72" rx="10" fill="var(--bv-bad-tint)" stroke="var(--bv-bad-border)" />
    <circle cx="36" cy="68" r="11" fill="var(--bv-bad)" />
    <text x="36" y="72" text-anchor="middle" fill="#ffffff" font-size="11" font-weight="700">1</text>
    <text x="192" y="95" text-anchor="middle" fill="var(--bv-bad-ink)" font-size="12.5" font-weight="700">지울 행이 0건인데 빈 구간까지 잠근다</text>
    <text x="192" y="116" text-anchor="middle" fill="var(--bv-muted)" font-size="11.5">범위 DELETE가 인접 인덱스 틈새에 갭 락을 건다</text>

    <line x1="192" y1="144" x2="192" y2="164" stroke="var(--bv-bad)" stroke-width="2" stroke-dasharray="2 4" stroke-linecap="round" />

    <rect x="36" y="168" width="312" height="72" rx="10" fill="var(--bv-node)" stroke="var(--bv-bad-border)" />
    <circle cx="36" cy="168" r="11" fill="var(--bv-bad)" />
    <text x="36" y="172" text-anchor="middle" fill="#ffffff" font-size="11" font-weight="700">2</text>
    <text x="192" y="195" text-anchor="middle" fill="var(--bv-bad-ink)" font-size="12.5" font-weight="700">이웃 회원의 새 장바구니 담기가 멈춰 선다</text>
    <text x="192" y="216" text-anchor="middle" fill="var(--bv-muted)" font-size="11.5">청소할 데이터가 없는데도 INSERT가 줄지어 대기</text>

    <!-- TO-BE Card -->
    <rect x="392" y="12" width="352" height="248" rx="14" fill="var(--bv-group)" stroke="var(--bv-border)" />
    <rect x="408" y="28" width="62" height="22" rx="6" fill="var(--bv-good-tint)" stroke="var(--bv-good-border)" />
    <text x="439" y="43" text-anchor="middle" fill="var(--bv-good-ink)" font-size="11" font-weight="700">TO-BE</text>
    <text x="480" y="44" fill="var(--bv-ink)" font-size="13" font-weight="700">일반 조회 후 기본키(ID)로만 삭제</text>

    <rect x="412" y="68" width="312" height="72" rx="10" fill="var(--bv-good-tint)" stroke="var(--bv-good-border)" />
    <circle cx="412" cy="68" r="11" fill="var(--bv-good)" />
    <text x="412" y="72" text-anchor="middle" fill="#ffffff" font-size="11" font-weight="700">1</text>
    <text x="568" y="95" text-anchor="middle" fill="var(--bv-good-ink)" font-size="12.5" font-weight="700">잠금 없는 SELECT로 만료 ID만 먼저 확인</text>
    <text x="568" y="116" text-anchor="middle" fill="var(--bv-muted)" font-size="11.5">대부분 0건이므로 아무 잠금 없이 그 자리에서 끝난다</text>

    <line x1="568" y1="144" x2="568" y2="164" stroke="var(--bv-good)" stroke-width="2" stroke-dasharray="2 4" stroke-linecap="round" />

    <rect x="412" y="168" width="312" height="72" rx="10" fill="var(--bv-node)" stroke="var(--bv-good-border)" />
    <circle cx="412" cy="168" r="11" fill="var(--bv-good)" />
    <text x="412" y="172" text-anchor="middle" fill="#ffffff" font-size="11" font-weight="700">2</text>
    <text x="568" y="195" text-anchor="middle" fill="var(--bv-ink)" font-size="12.5" font-weight="700">만료 행이 있을 때만 딱 그 ID만 집어 삭제</text>
    <text x="568" y="216" text-anchor="middle" fill="var(--bv-muted)" font-size="11.5">빈 구간을 잠그지 않아 다른 회원의 INSERT와 무관</text>
  </svg>
</figure>

기존 범위 `DELETE`에서는 지울 데이터가 0건이어도 인덱스 빈 틈에 잠금이 걸려(①) 다른 회원의 담기 요청까지 발이 묶였다(②). 바꾼 구조에서는 대부분의 요청이 가벼운 조회 한 번으로 잠금 없이 끝나고(①), 실제로 24시간 지난 키가 발견될 때만 해당 기본키 행만 정확히 집어 지우므로 이웃 회원의 담기를 전혀 방해하지 않는다(②).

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

다시 응답 단절 프록시를 끼워 프론트엔드와 백엔드를 함께 검증해 보니 차이는 분명했다. 키가 없던 시절에는 커밋 직후 응답 끊김 두 번과 답답해진 사용자의 재클릭 한 번이 겹치며 수량이 4에서 7로 세 권이나 불어났다. 반면 키를 붙인 뒤에는 응답 끊김 네 번과 재클릭 한 번으로 총 다섯 번의 중복 요청이 서버를 두드렸는데도 장바구니 수량은 1에서 2로 정확히 한 권만 올라갔다. 프론트엔드 역시 네트워크 오류나 `5xx`, `CONCURRENT_CHANGE`가 나면 들고 있던 키를 그대로 재사용하고, 정상 응답을 받거나 장바구니 목록을 새로 불러왔을 때만 키를 폐기해 사용자가 의도적으로 한 권 더 담는 동작은 막히지 않도록 호흡을 맞췄다.[^2]

## 마치며

돌이켜보면 동시성과 멱등성을 다루는 일은 한적한 골목길에는 필요 없던 신호등을 교차로에 세우는 일과 닮았다. 차가 한 대씩만 지나갈 때는 아무 규칙이 없어도 사고가 나지 않지만, 두 방향에서 동시에 진입하거나 신호가 도중에 끊기는 순간 충돌은 어김없이 찾아온다. 엔티티에 `@Version` 하나를 붙여 두었다고 해서 모든 정합성 문제가 해결된 것처럼 안심하기 쉽지만, 낙관적 락 하나만으로는 '재시도할 사람이 없는 비동기 작업의 충돌'도, '이미 커밋된 뒤에 도착한 중복 요청'도 막아 내지 못했다.

상태를 바꾸는 쓰기 API를 설계할 때는 세 가지 질문을 습관처럼 던져 볼 만하다. 이 요청이 동시에 두 번 들어오면 어떻게 되는가, 서버가 커밋한 직후 응답 선만 끊어져 똑같은 요청이 다시 오면 어떻게 되는가, 그리고 충돌이 났을 때 누가 다시 시도할 수 있는가.

결국 견고한 정합성은 거창하고 비싼 분산 인프라를 새로 도입하는 데서 오지 않는다. 트랜잭션의 경계가 어디서 시작해 어디서 끝나는지, 그리고 우리가 무심코 날린 쿼리 한 줄이 데이터베이스 안에서 어떤 잠금을 남기는지 끝까지 눈으로 확인하는 집요함에서 결정된다.

[^1]: 동시성 테스트 역시 `Thread.sleep` 같은 우연한 타이밍에 기대지 않고, Testcontainers MySQL에서 사용자 쓰기 트랜잭션이 장바구니 행 잠금을 쥔 채 대기하는 상태를 프로세스 목록으로 확인한 뒤 커밋시켜 버전 충돌을 100% 재현해 검증했다.
[^2]: 프론트엔드가 키를 메모리에만 보관하므로 브라우저를 새로고침한 뒤 다시 누르면 새로운 담기 의도로 간주해 새 키를 발급한다. 또한 재방문이 없는 휴면 장바구니의 마지막 키는 테이블에 남을 수 있어, 향후 테이블 규모가 커지면 PK 단위 배치 정리를 추가할 기준을 두었다.
