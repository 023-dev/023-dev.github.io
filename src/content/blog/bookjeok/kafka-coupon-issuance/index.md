---
visible: false
title: "Kafka로 쿠폰 발급 비동기 처리하기: 접수와 발급을 분리한 이유"
date: 2026-12-12 12:00:00
tags:
  - 북적북적
  - Kafka
  - 쿠폰
series: "북적북적 개발기"
---

## 1. 문제 상황: 재고는 정확해야 하고, 응답은 빨라야 한다

선착순 쿠폰 발급은 짧은 시간에 엄청난 요청이 한꺼번에 몰립니다.
여기서 지켜야 할 약속은 단순합니다.

1. 준비한 재고보다 많이 발급되면 안 됩니다.
2. 이미 받은 사용자가 같은 쿠폰을 다시 받는 일도 없어야 합니다.

그런데 발급 요청마다 MySQL에 저장하고 나서 응답하면, **DB 저장 속도가 곧 사용자 응답 속도**가 됩니다.
트래픽이 몰릴수록 커넥션 대기가 길어집니다.

더 까다로운 문제는 실패 구간입니다.
중간에 네트워크 오류나 프로세스 중단이 나면 **'재고는 줄었는데 발급 기록은 없는' 상태**가 생길 수도 있습니다.

그래서 제가 풀어야 했던 문제는 단순히 속도를 빠르게 만드는 것이 아니었습니다.
**재고 판정을 먼저 확정하면서도, 최종 발급 기록이 빠지지 않게 만드는 일**이었습니다.

---

## 2. 접근 방법: Redis로 확정하고, Kafka로 미루기

그래서 발급을 **'접수'**와 **'발급 반영'** 두 단계로 나눴습니다.

![Kafka 기반 쿠폰 비동기 발급 흐름](./kafka-flow.png)

### [ 발급 흐름 5단계 ]

| 단계 | 처리 | 보장하려는 것 |
| --- | --- | --- |
| 1. 접수 | Redis Lua로 재고 차감 + 미발행 요청 기록 후 `202` 반환 | 재고 판정과 기록의 원자성 |
| 2. 발행 | Kafka 발행 확인 뒤 Redis 기록 ACK | 발행 전 유실 구간 추적 |
| 3. 반영 | 소비자가 MySQL 저장 커밋 후 오프셋 반영 | 저장 전 장애 시 재처리 |
| 4. 복구 | DLT + `issuance_dlt_log` 기록, 최대 100건 선별 재발행 | 실패를 골라 되살리기 |
| 5. 대사 | 기본 60초 간격 정기 대사 | 수량 불일치 조기 발견 |

발급 API는 Redis Lua 스크립트로 재고 차감과 미발행 요청 기록을 함께 처리한 뒤 **`202 Accepted`**를 반환합니다.
두 작업이 단일 스크립트에서 실행되므로, 재고만 줄고 기록이 남지 않는 틈을 크게 줄일 수 있습니다.

이후 Kafka 발행이 확인되면 Redis에 남긴 기록을 ACK로 정리하고, 소비자가 MySQL에 발급을 저장합니다.
사용자는 DB 저장을 기다리지 않지만, 시스템 내부에서는 접수된 요청이 Kafka를 거쳐 결국 DB에 반영되는 구조입니다.

이 전환은 PR #559 '쿠폰 비동기 발급을 Kafka로 전환'(2026-11-11)에서 진행했습니다.

---

## 3. 실제 구현: 소비자의 커밋 순서와 실패 복구 경로

### [ 1) 저장 커밋 후 오프셋 반영 ]

Kafka 소비자에서 가장 먼저 정해야 하는 것은 **언제 오프셋을 커밋할 것인가**입니다.

- **오프셋 먼저 커밋**: 저장 전에 소비자가 죽으면 메시지가 영영 사라집니다(At-Most-Once).
- **저장 커밋 후 오프셋 반영**: 저장 전에 죽으면 메시지를 다시 읽습니다(At-Least-Once).

쿠폰 발급은 유실되면 안 되므로 **저장 커밋 후 오프셋 반영**을 선택했습니다.
소비자는 메시지를 `IssuanceRequested`로 변환해 `PersistAcceptedCouponIssueUseCase`로 DB에 저장하고, 레코드 단위 처리가 끝난 뒤 오프셋을 반영합니다. (`bookjeok`: `src/main/java/com/book/core/coupon/infrastructure/messaging/CouponIssueKafkaConsumer.java`)

```java
@KafkaListener(
    topics = "${coupon.kafka.topic}",
    groupId = "${coupon.kafka.group:book-coupon-issuance-redis}",
    concurrency = "${coupon.kafka.workers:1}",
    ackMode = "RECORD",
    properties = "auto.offset.reset=earliest"
)
public void receive(final String payload) {
    persistence.execute(objectMapper.readValue(payload, IssuanceRequested.class));
}
```

반대로 DB 저장은 커밋됐는데 오프셋 반영 전에 장애가 나면 같은 메시지를 다시 처리할 수 있습니다.
그래서 소비자 쪽의 중복 처리 방어(멱등성)는 반드시 함께 확인해야 합니다.

### [ 2) DLT(Dead Letter Topic)와 선별 재발행 ]

재시도를 모두 소진한 요청을 그냥 버리면 쿠폰이 조용히 증발합니다.
그래서 실패한 메시지는 `book.coupon-issuance.redis.v1.DLT` 토픽에 남기고, 원문과 예외 유형을 `issuance_dlt_log` 테이블에 저장합니다.

운영자는 관리자 API로 **최대 100건씩 선별 재발행**할 수 있어, 실패를 통째로 흘려보내지 않고 골라서 되살릴 수 있습니다.
이 복구 경로는 PR #560과 #567에서 다뤘습니다.

### [ 3) 정기 대사 스케줄러 ]

비동기 구조는 잠깐의 지연을 허용하지만, 영구적인 어긋남은 허용하면 안 됩니다.
기본 60초 간격의 정기 대사로 아래 등식이 성립하는지 확인합니다.

```text
전체 수량 - DB 발급 수량 - 미반영 예약 - Redis 잔량 = 0
```

이 값이 0이 아니면 수량 불일치를 조기에 발견할 수 있습니다. (`bookjeok`: `src/main/java/com/book/core/coupon/infrastructure/reconciliation/CouponReconciler.java`)

```java
@Scheduled(fixedDelayString = "${coupon.reconcile.delay-ms:60000}", scheduler = "couponReconcileExecutor")
void reconcileConfiguredCoupons() {
    for (final long couponId : couponIds) {
        try {
            reconcile.execute(couponId).ifPresentOrElse(
                result -> log.atInfo().addKeyValue("couponId", couponId)
                    .addKeyValue("outcome", result.outcome())
                    .addKeyValue("stockDifference", result.stockDifference())
                    .log("[COUPON] 재고 대사"),
                () -> log.atWarn().addKeyValue("couponId", couponId)
                    .log("[COUPON] 대사 대상 쿠폰을 찾을 수 없습니다."));
        } catch (final RuntimeException failure) {
            log.atWarn().addKeyValue("couponId", couponId)
                .addKeyValue("errorType", failure.getClass().getSimpleName())
                .log("[COUPON] 재고 대사 실패");
        }
    }
}
```

---

## 4. 결과와 아직 측정하지 못한 것

구조적으로는 사용자 응답이 DB 저장 완료를 기다리지 않게 됐습니다.
실패한 발급도 DLT와 로그 테이블에서 확인해 선별 재발행할 수 있고, 60초 간격 대사로 수량 불일치를 빠르게 알아차릴 수 있게 됐습니다.

다만 응답 지연이 얼마나 줄었는지, 초당 몇 건까지 처리하는지는 아직 측정값이 없습니다.
전환 전후 p50/p95 응답 시간, 동시 요청 수, 소비자 처리량과 지연, DLT 발생 건수는 추후 부하 조건과 측정 구간을 맞춰 직접 측정해 보완할 예정입니다.

---

## 5. 배운 점과 트레이드오프

비동기로 바꾸면 문제는 사라지는 것이 아니라 **운영 규칙으로 옮겨 갑니다.**

- **`202`의 의미**: 발급 완료가 아니라 **발급 요청 접수 완료**입니다. 사용자 화면과 안내 문구도 그 의미에 맞춰야 합니다.
- **Redis 복제 전 장애**: 복제가 끝나기 전에 `202`를 반환한 요청은 주 노드 장애 뒤 유실될 수 있습니다.
- **지연 반영**: 소비가 늦어지면 행사 종료 시각 이후에도 MySQL에 발급이 반영될 수 있습니다.

그래서 저는 이 경계 조건을 `docs/runbooks/coupon-kafka.md` 런북에 그대로 적어 두었습니다.
돌이켜보면 **Kafka를 도입하는 것보다, '어디까지 보장하고 어디부터는 운영으로 메우는가'를 문서로 남기는 일이 더 중요**했던 것 같습니다.

다음 단계로는 부하 테스트로 소비자 병목을 측정하고, 재발행 절차를 실제 장애 훈련으로 검증해 보고 싶습니다.

---

## 참고 링크

- 올리브영 테크블로그, 「비동기 요청-응답 패턴으로 풀어낸 발주 서비스 개발기」: https://www.oliveyoung.tech/2025-06-30/purchase-order-service/
- 올리브영 테크블로그, 「45분 배치에서 준실시간으로! 다수 도메인 데이터를 Kafka로 통합한 전환기」: https://www.oliveyoung.tech/2026-04-22/display-benefits-migration/
