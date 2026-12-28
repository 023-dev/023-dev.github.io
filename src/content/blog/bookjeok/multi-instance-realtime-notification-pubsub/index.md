---
visible: true
title: "멀티 인스턴스 SSE 실시간 알림 누락 막기: DB 커밋 후 발행, Redis Pub/Sub, 재구독 동기화 설계기"
description: "단일 서버 SSE 전달이 멀티 인스턴스 환경에서 알림을 누락하는 문제를 @TransactionalEventListener(AFTER_COMMIT) + Redis Pub/Sub fan-out과 재구독 시 목록 재조회(sync_required) 신호로 해결한 기록입니다."
heroImage: "./thumbnail.png"
date: 2026-12-02 08:58:02
tags:
  - SSE
  - Redis
  - PubSub
  - Spring
  - 분산시스템
---

로컬에서는 멀쩡히 도착하던 실시간 알림이 서버를 2대로 늘리는 순간 절반씩 사라진다면 어디부터 의심해야 할까요? 알림을 저장한 서버와 사용자가 SSE 연결을 맺고 있는 서버가 서로 다르면, 단일 서버 메모리 맵만 조회하는 구조에서는 알림이 조용히 증발합니다.

이 글에서는 멀티 인스턴스 환경의 SSE 알림 누락과 롤백 유령 알림 문제를 **DB 커밋 후 알림 ID 발행 + Redis Pub/Sub fan-out + 재구독 시 목록 재조회(`sync_required`) 신호**로 풀어낸 과정을 정리합니다. 먼저 단일 서버 기준의 SSE 생명주기와 트랜잭션 경계를 검증한 뒤, 로컬 전달 경로를 Redis Pub/Sub으로 교체해 멀티 인스턴스 환경으로 확장했습니다.

---

## 멀티 인스턴스에서 왜 실시간 알림이 사라지는가

기존 알림 조회는 클라이언트가 주기적으로 목록 API를 호출하는 숏 폴링 방식이었습니다. 이를 실시간 SSE(Server-Sent Events)로 전환할 때 두 가지 구조적 문제를 먼저 풀어야 했습니다.

1. **롤백된 트랜잭션의 유령 알림**: `CreateNotificationUseCase`가 DB에 알림을 저장하자마자 바로 SSE로 밀어 넣으면, 뒤이어 같은 트랜잭션이 롤백됐을 때 클라이언트는 DB에 존재하지 않는 알림을 받게 됩니다.
2. **인스턴스 간 연결 불일치**: 서버가 2대 이상으로 늘어나면 문제가 커집니다. 사용자 A는 인스턴스 1에 SSE 연결을 유지하고 있는데, 주문 결제나 재고 임박 이벤트가 인스턴스 2에서 알림을 생성하면 인스턴스 2의 메모리에는 사용자 A의 `SseEmitter`가 없습니다. 단일 서버 메모리 맵(`ConcurrentHashMap`)만 조회해서는 다른 서버에 붙은 사용자에게 알림을 전달할 수 없습니다.

---

## 단일 서버 SSE 생명주기와 커밋 경계 고정

멀티 인스턴스 메시징을 얹기 전에, 먼저 단일 서버에서 **SSE 연결 관리·하트비트·트랜잭션 커밋 경계**가 정확히 동작하는지 분리해 검증했습니다.

### 페이로드 대신 `notificationId`만 보내는 이유

알림 생성 시 `CreateNotificationUseCase`는 알림을 저장하고 스프링 이벤트(`NotificationCreatedEvent(userId, id)`)를 발행합니다.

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

### `SseEmitter` 연결 정리와 Heartbeat

`NotificationStreamManager`는 연결마다 180초 타임아웃(`TIMEOUT_MILLIS = 180_000L`)을 두고, `onCompletion` / `onTimeout` / `onError` 콜백 모두에서 `AtomicBoolean closed`로 중복 해제 없이 `streams` 맵과 사용자 구독을 정리합니다.

- 연결 직후 `connected` 이벤트를 보내 프록시나 클라이언트가 스트림 개설을 즉시 인지하게 합니다.
- 주기적인 `heartbeat` 주석 프레임 전송 중 `IOException`이 나면 죽은 연결을 즉시 닫아 메모리 누수를 막습니다.
- Micrometer 메트릭(`notification.sse.connections`, `notification.sse.delivery`, `notification.sse.heartbeat`)을 연결해 운영 관측 지점을 확보했습니다.

---

## DB 커밋 후 Redis Pub/Sub 발행과 재구독 동기화

단일 서버 기반이 검증된 직후, 로컬 구독자에게 직접 쏘던 경로를 **Redis Pub/Sub**으로 교체해 모든 인스턴스가 동일한 경로로 알림을 받도록 확장했습니다.

<figure class="bv-figure">
  <div class="bv-header">
    <p class="bv-title">멀티 인스턴스 SSE 실시간 알림 전달 및 재구독 복구 구조</p>
    <p class="bv-subtitle">DB 커밋 이후에만 Redis Pub/Sub 발행 → 전체 인스턴스 fan-out → 단절 복구 시 sync_required 신호 전송</p>
  </div>
  <svg class="bv-svg" viewBox="0 0 760 364" role="img" aria-label="인스턴스 2에서 DB 커밋 후 Redis Pub/Sub으로 알림 ID를 발행하면 인스턴스 1과 2가 모두 구독해 연결된 SSE 클라이언트에게 전달하고, 롤백 시 발행을 차단하며 재구독 시 sync_required 신호로 목록 재조회를 유도하는 아키텍처 다이어그램">
    <!-- Top: Instance 2 & MySQL -->
    <rect x="20" y="14" width="336" height="104" rx="14" fill="var(--bv-group)" stroke="var(--bv-border)" />
    <text x="38" y="38" fill="var(--bv-muted)" font-size="12" font-weight="600">Instance 2 (알림 생성 서버)</text>
    <rect x="38" y="52" width="142" height="50" rx="10" fill="var(--bv-node)" stroke="var(--bv-border)" />
    <text x="109" y="74" text-anchor="middle" fill="var(--bv-ink)" font-size="12" font-weight="600">CreateNotification</text>
    <text x="109" y="92" text-anchor="middle" fill="var(--bv-muted)" font-size="11">DB 저장 + 이벤트 발행</text>
    <rect x="196" y="52" width="142" height="50" rx="10" fill="var(--bv-node)" stroke="var(--bv-border)" />
    <text x="267" y="74" text-anchor="middle" fill="var(--bv-ink)" font-size="12" font-weight="600">AFTER_COMMIT</text>
    <text x="267" y="92" text-anchor="middle" fill="var(--bv-muted)" font-size="11">커밋 확정 후에만 발행</text>

    <!-- Arrow Instance 2 -> Redis -->
    <line x1="362" y1="77" x2="418" y2="77" stroke="var(--bv-muted)" stroke-width="2" stroke-dasharray="2 5" stroke-linecap="round" />
    <text x="390" y="66" text-anchor="middle" fill="var(--bv-muted)" font-size="11" font-weight="600">publish</text>

    <!-- Top Right: Redis Pub/Sub (Primary Highlight) -->
    <rect x="424" y="14" width="316" height="104" rx="14" fill="var(--bv-good-tint)" stroke="var(--bv-good-border)" />
    <text x="442" y="38" fill="var(--bv-good-ink)" font-size="12" font-weight="600">Redis Pub/Sub Channel</text>
    <rect x="442" y="52" width="280" height="50" rx="10" fill="var(--bv-node)" stroke="var(--bv-good-border)" />
    <text x="582" y="74" text-anchor="middle" fill="var(--bv-good-ink)" font-size="12.5" font-weight="600">book:notification:created</text>
    <text x="582" y="92" text-anchor="middle" fill="var(--bv-muted)" font-size="11.5">payload: userId:notificationId (본문 미포함)</text>

    <!-- Fan-out arrows -->
    <line x1="510" y1="124" x2="210" y2="180" stroke="var(--bv-muted)" stroke-width="2" stroke-dasharray="2 5" stroke-linecap="round" />
    <line x1="650" y1="124" x2="570" y2="180" stroke="var(--bv-muted)" stroke-width="2" stroke-dasharray="2 5" stroke-linecap="round" />
    <rect x="272" y="139" width="216" height="24" rx="12" fill="var(--bv-surface)" />
    <text x="380" y="155" text-anchor="middle" fill="var(--bv-muted)" font-size="12" font-weight="600">Allowed · 전체 인스턴스 fan-out 구독</text>

    <!-- Bottom Left: Instance 1 (User A SSE) -->
    <rect x="20" y="186" width="346" height="114" rx="14" fill="var(--bv-group)" stroke="var(--bv-border)" />
    <text x="38" y="210" fill="var(--bv-muted)" font-size="12" font-weight="600">Instance 1 (User A SSE 연결 보유)</text>
    <rect x="38" y="224" width="146" height="58" rx="10" fill="var(--bv-node)" stroke="var(--bv-border)" />
    <text x="111" y="248" text-anchor="middle" fill="var(--bv-ink)" font-size="12" font-weight="600">RedisSubscriber</text>
    <text x="111" y="266" text-anchor="middle" fill="var(--bv-muted)" font-size="11">로컬 SseEmitter 조회</text>
    <rect x="200" y="224" width="148" height="58" rx="10" fill="var(--bv-good-tint)" stroke="var(--bv-good-border)" />
    <text x="274" y="248" text-anchor="middle" fill="var(--bv-good-ink)" font-size="12" font-weight="600">User A SSE 전달</text>
    <text x="274" y="266" text-anchor="middle" fill="var(--bv-good-ink)" font-size="11">notificationId → 목록 조회</text>

    <!-- Bottom Right: Reconnect / Sync Recovery -->
    <rect x="394" y="186" width="346" height="114" rx="14" fill="var(--bv-group)" stroke="var(--bv-border)" />
    <text x="412" y="210" fill="var(--bv-muted)" font-size="12" font-weight="600">Redis 일시 단절 · 재구독 복구 경로</text>
    <rect x="412" y="224" width="146" height="58" rx="10" fill="var(--bv-bad-tint)" stroke="var(--bv-bad-border)" />
    <text x="485" y="248" text-anchor="middle" fill="var(--bv-bad-ink)" font-size="12" font-weight="600">구독 단절 구간</text>
    <text x="485" y="266" text-anchor="middle" fill="var(--bv-muted)" font-size="11">5초 간격 자동 재시도</text>
    <rect x="574" y="224" width="148" height="58" rx="10" fill="var(--bv-node)" stroke="var(--bv-border)" />
    <text x="648" y="248" text-anchor="middle" fill="var(--bv-ink)" font-size="12" font-weight="600">sync_required 전송</text>
    <text x="648" y="266" text-anchor="middle" fill="var(--bv-muted)" font-size="11">클라이언트 목록 재조회</text>

    <!-- Bottom Guard Banner -->
    <rect x="20" y="314" width="720" height="38" rx="10" fill="var(--bv-bad-tint)" stroke="var(--bv-bad-border)" />
    <text x="380" y="338" text-anchor="middle" fill="var(--bv-bad-ink)" font-size="12.5" font-weight="600">Blocked · DB 트랜잭션 롤백 시 Redis 발행·SSE 전송 원천 차단 / Redis 장애 시 DB 저장 트랜잭션 격리</text>
  </svg>
</figure>

### 트랜잭션 커밋 이후에만 Redis로 발행

`NotificationRedisPublisher`는 `@TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)`로 묶어, DB 트랜잭션이 실제로 커밋된 뒤에만 `book:notification:created` 채널에 `userId:notificationId`를 발행합니다.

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

### 발행 서버도 같은 구독 경로를 타고, 재구독 시 재조회 신호 전송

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

## 기술 선택 기준표

| 고민 지점 | 선택지 비교 | 최종 선택과 이유 |
| --- | --- | --- |
| 서버 간 전달 브로커 | Kafka / Redis Streams vs **Redis Pub/Sub** | 알림 원본은 이미 MySQL에 저장됨. 브로커 영속성보다 단순한 전체 인스턴스 fan-out이 목적이며, 단절 구간은 `sync_required` + 목록 API로 보완 가능 |
| SSE 전송 페이로드 | 알림 전체 JSON vs **`notificationId`만 전송** | 민감 정보 노출 및 스키마 결합을 줄이고, 목록 API를 단일 진실 원천으로 유지 |
| 알림 발행 시점 | 서비스 메서드 내부 직접 발행 vs **`AFTER_COMMIT` 리스너** | 롤백된 트랜잭션의 알림이 클라이언트에 전달되는 유령 알림 원천 차단 |

---

## 검증 결과 및 측정 한계와 트레이드오프

### 검증 결과

- 단일 서버 SSE 기반: 단위·HTTP 계약·아키텍처 테스트 1,338건, 통합 테스트 241건 통과. MySQL Testcontainers에서 커밋 후 1회 수신, 롤백 시 미수신 검증.
- 멀티 인스턴스 Pub/Sub: `NotificationRedisFanoutIntegrationTest` 등 Redis 통합 테스트 2건, MySQL·Redis 알림 저장소 통합 테스트 6건 통과. Redis 재구독 직후 `sync_required` 신호 전달과 후속 알림 수신, Redis 장애 상태에서의 앱 정상 기동(`NotificationRedisUnavailableApplicationTest`)까지 검증했습니다.

### 측정 한계와 트레이드오프

- **Redis 단절 중 실시간 유실**: Redis Pub/Sub은 fire-and-forget 방식이므로 단절된 동안 발행된 이벤트는 브로커에서 재전송되지 않습니다. 복구 시 `sync_required` 신호로 목록 API 재조회를 유도하고, 최악의 경우에도 최근 20개 목록 API에서 확인할 수 있도록 트레이드오프를 뒀습니다.
- **로컬 통합 테스트 범위의 한계**: 실제 브라우저에서의 재연결·목록 갱신 흐름, 로드 밸런서(Nginx/ALB)를 거친 SSE 타임아웃·앱 재시작 드레이닝, 대규모 동시 SSE 연결 부하는 이번 PR 범위에서 검증하지 않았습니다.
- **브로드캐스트 팬아웃 비용**: 현재는 단일 채널(`book:notification:created`)로 모든 인스턴스가 이벤트를 수신해 로컬 맵을 조회합니다. 인스턴스 수와 초당 알림 발행량이 크게 늘어나면 사용자 해시 기반 채널 샤딩이나 전용 라우팅 테이블을 검토해야 합니다.

---

## 실무 적용 체크리스트

- [ ] 알림·이벤트 외부 발행이 DB 트랜잭션 커밋 이후(`AFTER_COMMIT`)에만 실행되도록 보장했는가?
- [ ] SSE 연결의 `onCompletion`, `onTimeout`, `onError`와 `heartbeat` 실패 경로가 모두 멱등하게 메모리에서 해제되는가?
- [ ] Redis Pub/Sub처럼 영속성이 없는 브로커를 쓸 때, 재구독 직후 클라이언트가 누락을 메울 수 있는 동기화 신호(`sync_required`)를 설계했는가?
- [ ] Redis 장애 시에도 알림 저장 트랜잭션과 애플리케이션 기동이 실패하지 않도록 격리했는가?

---

## 마치며

실시간 알림 기능을 처음 붙일 때는 흔히 "메시지를 얼마나 빠르게 쏠 것인가"에 먼저 시선이 갑니다. 하지만 서버가 두 대 이상이 되고 네트워크가 잠시 흔들리는 순간, 진짜 중요한 질문은 속도가 아니라 "DB와 알림 상태가 어긋나지 않는가, 끊겼다가 다시 붙었을 때 빠진 조각을 메울 수 있는가"로 바뀝니다.

실시간 푸시 시스템을 설계할 때는 무거운 브로커부터 고르기 전에 "데이터의 단일 진실 원천은 어디에 있는가, 브로커가 잠깐 죽어도 본업이 살아남는가, 재연결 직후 클라이언트가 상태를 맞출 수 있는가"를 먼저 따져 보는 편이 훨씬 단단한 구조를 만듭니다. 알림 원본은 MySQL에 두고, SSE와 Redis Pub/Sub은 가벼운 깨우기 신호 역할에만 집중시켰기 때문에 구현 복잡도와 장애 범위를 모두 줄일 수 있었습니다.

결국 분산 환경의 실시간 기능도 완벽한 전달을 맹신하기보다 실패와 단절을 전제로 복구 경로를 열어 두는 트레이드오프의 연속입니다. 멀티 인스턴스 환경에서 SSE나 Redis Pub/Sub 도입을 고민하는 분들께 이 설계가 실용적인 출발점이 되길 바랍니다.

| 단계 | 핵심 문제 | 해결 전략 | 검증 범위 | 관련 PR (머지일) |
| --- | --- | --- | --- | --- |
| 단일 서버 SSE 기반 | 롤백된 알림 전송 위험, 끊긴 SSE 연결 메모리 누수 | `@TransactionalEventListener(AFTER_COMMIT)`으로 알림 ID만 전송 + heartbeat/timeout(180s) 정리 | 단위·HTTP 계약·아키텍처 1,338건, 통합 241건 통과 | #618 (2026-12-02) |
| 멀티 인스턴스 Pub/Sub | 알림 생성 서버 ≠ SSE 연결 서버 시 알림 미전달, Redis 재연결 구간 유실 | `book:notification:created` Redis Pub/Sub 발행·구독 + 5초 간격 구독 재시도 + 복구 시 `sync_required` 전송 | Redis fan-out 통합 테스트 2건, MySQL·Redis 알림 저장소 통합 테스트 6건 통과 | #606 (2026-12-02) |
