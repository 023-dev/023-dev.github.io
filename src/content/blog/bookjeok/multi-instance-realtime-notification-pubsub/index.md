---
visible: true
title: "멀티 인스턴스 SSE 실시간 알림 누락 막기: DB 커밋 후 발행, Redis Pub/Sub, 재구독 동기화 설계기"
description: "단일 서버 SSE 전달이 멀티 인스턴스 환경에서 알림을 누락하는 문제를 @TransactionalEventListener(AFTER_COMMIT) + Redis Pub/Sub fan-out과 재구독 시 목록 재조회(sync_required) 신호로 해결한 기록입니다."
heroImage: "./thumbnail.png"
date: 2026-12-02 08:58:02
tags:
  - 북적북적
  - SSE
  - Redis
  - PubSub
  - Spring
  - 분산시스템
series: "북적북적 개발기"
---

알림을 생성한 서버와 사용자가 SSE 연결을 맺은 서버가 다르면 실시간 알림이 그대로 누락되는 문제를 **DB 커밋 후 알림 ID 발행 + Redis Pub/Sub fan-out + 재구독 시 목록 재조회 신호**로 해결한 기록입니다. 먼저 단일 서버 기준의 SSE 생명주기와 트랜잭션 경계를 검증한 뒤(PR #618), 로컬 전달 경로를 Redis Pub/Sub으로 교체해 멀티 인스턴스 환경으로 확장했습니다(PR #606).

| 단계 | 핵심 문제 | 해결 전략 | 검증 범위 | 관련 PR (머지일) |
| --- | --- | --- | --- | --- |
| 1. 단일 서버 SSE 기반 | 롤백된 알림 전송 위험, 끊긴 SSE 연결 메모리 누수 | `@TransactionalEventListener(AFTER_COMMIT)`으로 알림 ID만 전송 + heartbeat/timeout(180s) 정리 | 단위·HTTP 계약·아키텍처 1,338건, 통합 241건 통과 | #618 (2026-12-02) |
| 2. 멀티 인스턴스 Pub/Sub | 알림 생성 서버 ≠ SSE 연결 서버 시 알림 미전달, Redis 재연결 구간 유실 | `book:notification:created` Redis Pub/Sub 발행·구독 + 5초 간격 구독 재시도 + 복구 시 `sync_required` 전송 | Redis fan-out 통합 테스트 2건, MySQL·Redis 알림 저장소 통합 테스트 6건 통과 | #606 (2026-12-02) |

---

## 1. 문제 상황: 멀티 인스턴스에서 왜 실시간 알림이 사라지는가

기존 알림 조회는 클라이언트가 주기적으로 목록 API를 호출하는 숏 폴링 방식이었습니다. 이를 실시간 SSE(Server-Sent Events)로 전환할 때 두 가지 구조적 문제를 먼저 풀어야 했습니다.

1. **롤백된 트랜잭션의 유령 알림**: `CreateNotificationUseCase`가 DB에 알림을 저장하자마자 바로 SSE로 밀어 넣으면, 뒤이어 같은 트랜잭션이 롤백됐을 때 클라이언트는 DB에 존재하지 않는 알림을 받게 됩니다.
2. **인스턴스 간 연결 불일치**: 서버가 2대 이상으로 늘어나면 문제가 커집니다. 사용자 A는 인스턴스 1에 SSE 연결을 유지하고 있는데, 주문 결제나 재고 임박 이벤트가 인스턴스 2에서 알림을 생성하면 인스턴스 2의 메모리에는 사용자 A의 `SseEmitter`가 없습니다. 단일 서버 메모리 맵(`ConcurrentHashMap`)만 조회해서는 다른 서버에 붙은 사용자에게 알림을 전달할 수 없습니다.

---

## 2. 1차 해결: 단일 서버 SSE 생명주기와 커밋 경계 고정 (PR #618)

멀티 인스턴스 메시징을 얹기 전에, 먼저 단일 서버에서 **SSE 연결 관리·하트비트·트랜잭션 커밋 경계**가 정확히 동작하는지 분리해 검증했습니다.

### [ 1) 페이로드 대신 `notificationId`만 보내는 이유 ]

알림 생성 시 `CreateNotificationUseCase`는 알림을 저장하고 스프링 이벤트(`NotificationCreatedEvent(userId, id)`)를 발행합니다(`src/main/java/com/book/core/notification/application/usecase/CreateNotificationUseCase.java`).

```java
// src/main/java/com/book/core/notification/application/usecase/CreateNotificationUseCase.java (PR #618)
@Transactional
public Long execute(final CreateNotificationCommand command) {
    final Long id = notificationRepository.save(new Notification(command.userId(), command.title(), command.body())).id();
    eventPublisher.publishEvent(new NotificationCreatedEvent(command.userId(), id));
    return id;
}
```

SSE 이벤트에는 제목이나 본문 전체를 싣지 않고 **`notificationId`만 전송**합니다.

- 브로드캐스트 채널(추후 Redis Pub/Sub)에 민감한 본문이나 긴 페이로드를 태우지 않아도 됩니다.
- 클라이언트는 `notificationId` 신호를 받으면 기존 인증된 목록 API를 호출해 최신 상태(읽음 여부 포함)를 단일 진실 원천(DB)에서 다시 가져옵니다.

### [ 2) `SseEmitter` 연결 정리와 Heartbeat ]

`NotificationStreamManager`는 연결마다 180초 타임아웃(`TIMEOUT_MILLIS = 180_000L`)을 두고, `onCompletion` / `onTimeout` / `onError` 콜백 모두에서 `AtomicBoolean closed`로 중복 해제 없이 `streams` 맵과 사용자 구독을 정리합니다(`src/main/java/com/book/core/notification/api/NotificationStreamManager.java`).

- 연결 직후 `connected` 이벤트를 보내 프록시나 클라이언트가 스트림 개설을 즉시 인지하게 합니다.
- 주기적인 `heartbeat` 주석 프레임 전송 중 `IOException`이 나면 죽은 연결을 즉시 닫아 메모리 누수를 막습니다.
- Micrometer 메트릭(`notification.sse.connections`, `notification.sse.delivery`, `notification.sse.heartbeat`)을 연결해 운영 관측 지점을 확보했습니다.

---

## 3. 2차 해결: DB 커밋 후 Redis Pub/Sub 발행과 재구독 동기화 (PR #606)

단일 서버 기반이 검증된 직후, 로컬 구독자에게 직접 쏘던 경로를 **Redis Pub/Sub**으로 교체해 모든 인스턴스가 동일한 경로로 알림을 받도록 확장했습니다.

### [ 1) 트랜잭션 커밋 이후에만 Redis로 발행 ]

`NotificationRedisPublisher`는 `@TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)`로 묶어, DB 트랜잭션이 실제로 커밋된 뒤에만 `book:notification:created` 채널에 `userId:notificationId`를 발행합니다(`src/main/java/com/book/core/notification/infrastructure/messaging/NotificationRedisPublisher.java`).

```java
// src/main/java/com/book/core/notification/infrastructure/messaging/NotificationRedisPublisher.java (PR #606)
@TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)
public void publish(final NotificationCreatedEvent event) {
    metrics.counter("notification.saved").increment();
    try {
        final Long subscriberCount = redis.convertAndSend(CHANNEL, event.userId() + ":" + event.notificationId());
        final String result = (subscriberCount == null || subscriberCount == 0) ? "no_subscribers" : "success";
        metrics.counter("notification.redis.publish", "result", result).increment();
    } catch (final RuntimeException exception) {
        metrics.counter("notification.redis.publish", "result", "failure").increment();
        log.atWarn().addKeyValue("notificationId", event.notificationId())
            .addKeyValue("errorType", exception.getClass().getSimpleName())
            .log("[NOTIFICATION] 저장된 알림의 Redis 발행에 실패했습니다.");
    }
}
```

- **롤백 차단**: MySQL Testcontainers 통합 테스트에서 트랜잭션 롤백 시 Redis 발행과 SSE 전송이 모두 일어나지 않는 것을 검증했습니다.
- **장애 격리**: Redis 발행이 실패하더라도 이미 DB에 저장된 알림 생성 트랜잭션은 롤백되지 않으며, 실패 메트릭(`notification.redis.publish{result=failure}`)과 경고 로그만 남깁니다.

### [ 2) 발행 서버도 같은 구독 경로를 타고, 재구독 시 재조회 신호 전송 ]

모든 인스턴스는 `NotificationRedisSubscriber`로 `book:notification:created` 채널을 구독합니다. 메시지를 받으면 `SubscribeNotificationsUseCase`에서 자신의 메모리에 연결된 `userId`의 `SseEmitter`를 찾아 `notificationId`를 전송합니다. 알림을 생성한 서버 자신도 별도 분기 없이 동일한 Pub/Sub 경로를 타므로, 단일 서버와 멀티 인스턴스 동작이 완전히 일관됩니다.

가장 신경 쓴 부분은 **Redis 연결이 일시적으로 끊겼다가 복구되는 구간**입니다. Redis Pub/Sub은 메시지를 보관하지 않으므로, 구독이 끊겨 있던 동안 발행된 알림은 유실됩니다.

```java
// src/main/java/com/book/core/notification/infrastructure/messaging/NotificationRedisSubscriber.java (PR #606)
@Override
public void onChannelSubscribed(final byte[] channel, final long count) {
    metrics.counter("notification.redis.subscribed").increment();
    metrics.counter("notification.redis.sync_required").increment();
    subscribers.notifySyncRequired();
}
```

1. **자동 재구독 감독(`NotificationRedisListenerSupervisor`)**: 앱 기동 시 Redis가 잠시 내려가 있더라도 앱 시작을 막지 않고, 데몬 스레드가 5초 간격(`RETRY_INTERVAL_SECONDS = 5`)으로 `listenerContainer.start()`를 재시도합니다.
2. **재구독 시 `sync_required` 브로드캐스트**: 구독이 처음 시작되거나 끊긴 뒤 복구되면 `onChannelSubscribed` 콜백이 실행됩니다. 이때 현재 서버에 연결된 모든 SSE 클라이언트에게 **`sync_required` 신호**를 보내, 클라이언트가 목록 API를 한 번 다시 조회해 단절 구간의 누락을 메우도록 설계했습니다.

---

## 4. 기술 선택 기준표

| 고민 지점 | 선택지 비교 | 최종 선택과 이유 |
| --- | --- | --- |
| 서버 간 전달 브로커 | Kafka / Redis Streams vs **Redis Pub/Sub** | 알림 원본은 이미 MySQL에 저장됨. 브로커 영속성보다 단순한 전체 인스턴스 fan-out이 목적이며, 단절 구간은 `sync_required` + 목록 API로 보완 가능 |
| SSE 전송 페이로드 | 알림 전체 JSON vs **`notificationId`만 전송** | 민감 정보 노출 및 스키마 결합을 줄이고, 목록 API를 단일 진실 원천으로 유지 |
| 알림 발행 시점 | 서비스 메서드 내부 직접 발행 vs **`AFTER_COMMIT` 리스너** | 롤백된 트랜잭션의 알림이 클라이언트에 전달되는 유령 알림 원천 차단 |

---

## 5. 검증 결과 및 측정 한계와 트레이드오프

### [ 검증 결과 ]

- **PR #618**: 단위·HTTP 계약·아키텍처 테스트 1,338건, 통합 테스트 241건 통과. MySQL Testcontainers에서 커밋 후 1회 수신, 롤백 시 미수신 검증.
- **PR #606**: `NotificationRedisFanoutIntegrationTest` 등 Redis 통합 테스트 2건, MySQL·Redis 알림 저장소 통합 테스트 6건 통과. Redis 재구독 직후 `sync_required` 신호 전달과 후속 알림 수신, Redis 장애 상태에서의 앱 정상 기동(`NotificationRedisUnavailableApplicationTest`)까지 검증했습니다.

### [ 측정 한계와 트레이드오프 ]

- **Redis 단절 중 실시간 유실**: Redis Pub/Sub은 fire-and-forget 방식이므로 단절된 동안 발행된 이벤트는 브로커에서 재전송되지 않습니다. 복구 시 `sync_required` 신호로 목록 API 재조회를 유도하고, 최악의 경우에도 최근 20개 목록 API에서 확인할 수 있도록 트레이드오프를 뒀습니다.
- **로컬 통합 테스트 범위의 한계**: 실제 브라우저에서의 재연결·목록 갱신 흐름, 로드 밸런서(Nginx/ALB)를 거친 SSE 타임아웃·앱 재시작 드레이닝, 대규모 동시 SSE 연결 부하는 이번 PR 범위에서 검증하지 않았습니다.
- **브로드캐스트 팬아웃 비용**: 현재는 단일 채널(`book:notification:created`)로 모든 인스턴스가 이벤트를 수신해 로컬 맵을 조회합니다. 인스턴스 수와 초당 알림 발행량이 크게 늘어나면 사용자 해시 기반 채널 샤딩이나 전용 라우팅 테이블을 검토해야 합니다.

---

## 6. 실무 적용 체크리스트

- [ ] 알림·이벤트 외부 발행이 DB 트랜잭션 커밋 이후(`AFTER_COMMIT`)에만 실행되도록 보장했는가?
- [ ] SSE 연결의 `onCompletion`, `onTimeout`, `onError`와 `heartbeat` 실패 경로가 모두 멱등하게 메모리에서 해제되는가?
- [ ] Redis Pub/Sub처럼 영속성이 없는 브로커를 쓸 때, 재구독 직후 클라이언트가 누락을 메울 수 있는 동기화 신호(`sync_required`)를 설계했는가?
- [ ] Redis 장애 시에도 알림 저장 트랜잭션과 애플리케이션 기동이 실패하지 않도록 격리했는가?
