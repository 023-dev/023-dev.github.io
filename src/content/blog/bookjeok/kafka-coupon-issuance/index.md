---
visible: true
title: "Kafka로 쿠폰 발급 비동기 처리하기: 접수와 발급을 분리한 이유"
date: 2026-12-12 12:00:00
tags:
  - 북적북적
  - Kafka
  - 쿠폰
series: "북적북적 개발기"
---

## 문제 상황

선착순 쿠폰 발급은 짧은 시간에 요청이 몰립니다.
재고보다 많이 발급되면 안 되고, 이미 받은 사용자가 다시 받는 일도 없어야 합니다.

그런데 발급 요청마다 데이터베이스에 저장하고 응답하면, 저장 속도가 곧 사용자 응답 속도가 됩니다.
트래픽이 몰릴수록 대기가 길어집니다.
중간에 실패하면 '재고는 줄었는데 발급 기록은 없는' 상태가 생길 수도 있습니다.

그래서 제가 풀어야 했던 문제는 단순히 속도를 빠르게 만드는 것이 아니었습니다.
**재고 판정을 먼저 확정하면서도, 최종 발급 기록이 빠지지 않게 만드는 일**이었습니다.

## 접근 방법

![Kafka 기반 쿠폰 비동기 발급 흐름](./kafka-flow.png)

그래서 발급을 '접수'와 '발급 반영' 두 단계로 나눴습니다.

발급 API는 Redis Lua 스크립트로 재고 차감과 미발행 요청 기록을 함께 처리한 뒤 `202`를 반환합니다.
재고 차감과 기록이 한 번에 이뤄지므로, 재고만 줄고 기록이 남지 않는 틈을 줄일 수 있습니다.

이후 Kafka 발행이 확인되면 Redis에 남긴 기록을 ACK로 정리하고, 소비자가 MySQL에 발급을 저장합니다.
사용자는 DB 저장을 기다리지 않지만, 시스템 내부에서는 접수된 요청이 Kafka를 거쳐 결국 DB에 반영되는 구조입니다.

이 전환은 PR #559 '쿠폰 비동기 발급을 Kafka로 전환'(2026-11-11)에서 진행했습니다.

## 구현

소비자는 메시지를 `IssuanceRequested`로 변환해 `PersistAcceptedCouponIssueUseCase`로 DB에 저장합니다.
MySQL 발급 저장을 커밋한 뒤에야 Kafka 오프셋을 반영합니다.

소비자 리스너는 `ackMode = "RECORD"`로 레코드 단위 처리를 마친 뒤 오프셋을 반영합니다. (`bookjeok`: `src/main/java/com/book/core/coupon/infrastructure/messaging/CouponIssueKafkaConsumer.java`)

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

순서를 이렇게 잡으면 저장 전에 장애가 나도 메시지를 다시 읽을 수 있습니다.
반대로 저장 후 오프셋 반영 전에 장애가 나면 같은 메시지를 다시 처리할 수 있으므로, 중복 처리에 대한 방어는 별도로 확인해야 합니다.

재시도를 모두 소진한 요청은 `book.coupon-issuance.redis.v1.DLT` 토픽에 남고, 원문과 예외 유형은 `issuance_dlt_log` 테이블에 저장됩니다.
운영자는 관리자 API로 최대 100건씩 선별 재발행할 수 있어, 실패를 통째로 흘려보내지 않고 골라서 되살릴 수 있습니다.

이 복구 경로는 PR #560과 #567에서 다뤘습니다.

## 발급 흐름 한눈에 보기

| 단계 | 처리 | 보장하려는 것 |
| --- | --- | --- |
| 1. 접수 | Redis Lua로 재고 차감 + 미발행 요청 기록 후 202 반환 | 재고 판정과 기록의 원자성 |
| 2. 발행 | Kafka 발행 확인 뒤 Redis 기록 ACK | 발행 전 유실 구간 추적 |
| 3. 반영 | 소비자가 MySQL 저장 커밋 후 오프셋 반영 | 저장 전 장애 시 재처리 |
| 4. 복구 | DLT + issuance_dlt_log 기록, 최대 100건 선별 재발행 | 실패를 골라 되살리기 |
| 5. 대사 | 기본 60초 간격 정기 대사 | 수량 불일치 조기 발견 |

## 결과와 수치

구조적으로는 사용자 응답이 DB 저장 완료를 기다리지 않게 됐습니다.
실패한 발급을 DLT와 로그 테이블에서 확인해 선별 재발행할 수도 있게 됐습니다.

또 기본 60초 간격의 정기 대사로 `전체 수량 - DB 발급 수량 - 미반영 예약 - Redis 잔량 = 0`인지 확인해, 수량이 어긋나면 조기에 발견할 수 있습니다.

다만 응답 지연이 얼마나 줄었는지, 초당 몇 건까지 처리하는지는 아직 측정값이 없습니다.
전환 전후 p50/p95 응답 시간, 동시 요청 수, 소비자 처리량과 지연, DLT 발생 건수는 추후 부하 조건과 측정 구간을 맞춰 직접 측정해 보완할 예정입니다.

## 배운 점과 트레이드오프

비동기로 바꾸면 문제는 사라지는 것이 아니라 운영 규칙으로 옮겨 갑니다.

`202`는 발급 완료가 아니라 발급 요청을 접수했다는 뜻입니다.
그래서 사용자 화면과 안내 문구도 그 의미에 맞춰야 합니다.

Redis 복제가 끝나기 전에 `202`를 반환한 요청은 주 노드 장애 뒤 유실될 수 있습니다.
소비가 늦으면 행사 종료 뒤에도 MySQL에 발급이 반영될 수 있습니다.

그래서 저는 이 경계 조건을 `docs/runbooks/coupon-kafka.md` 런북에 적어 두었습니다.
돌이켜보면 **Kafka를 도입하는 것보다, '어디까지 보장하고 어디부터는 운영으로 메우는가'를 문서로 남기는 일이 더 중요**했던 것 같습니다.

다음 단계로는 부하 테스트로 소비자 병목을 측정하고, 재발행 절차를 실제 장애 훈련으로 검증해 보고 싶습니다.

## 참고 링크

- 올리브영 테크블로그, 「비동기 요청-응답 패턴으로 풀어낸 발주 서비스 개발기」: https://www.oliveyoung.tech/2025-06-30/purchase-order-service/
- 올리브영 테크블로그, 「45분 배치에서 준실시간으로! 다수 도메인 데이터를 Kafka로 통합한 전환기」: https://www.oliveyoung.tech/2026-04-22/display-benefits-migration/
