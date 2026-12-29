---
visible: true
title: "서버를 늘리자 절반씩 사라진 실시간 알림"
description: "단일 서버에서는 멀쩡하던 SSE 알림이 다중 서버와 트랜잭션 경계에서 증발하거나 유령 알림으로 새어 나가는 문제를 푼다."
heroImage: "./thumbnail.png"
date: 2026-12-02 08:58:02
tags:
  - SSE
  - Redis
  - PubSub
  - Spring
  - 분산시스템
---

로컬 개발 환경에서는 한 번도 빠짐없이 도착하던 실시간 알림이 서버를 두 대로 늘리는 순간 절반씩 감쪽같이 사라진다면 어디부터 의심해야 할까? 에러 로그조차 한 줄 남지 않는다. 원인은 의외로 단순한 곳에 있다. 알림을 생성해 DB에 저장한 서버와 사용자가 실시간 연결을 맺고 기다리는 서버가 더 이상 같은 기계가 아니기 때문이다.

몇 초마다 새 알림이 없는지 서버에 계속 물어보던 숏 폴링(Short Polling)을 걷어내고, 한 번 열어 둔 HTTP 연결로 서버가 새 소식을 즉시 흘려보내는 SSE(Server-Sent Events) 기반 실시간 알림으로 전환하면서 우리는 단일 서버에서는 보이지 않던 두 개의 경계와 마주했다. 하나는 **트랜잭션이 롤백될 때 새어 나가는 유령 알림**이었고, 다른 하나는 **서버가 여러 대일 때 끊어지는 메모리 경계**였다.

## 유령 알림과 끊어진 메모리 경계

처음 SSE를 붙일 때 가장 저지르기 쉬운 실수는 알림 엔티티를 `save()` 한 바로 다음 줄에서 곧장 연결된 클라이언트에게 이벤트를 밀어 넣는 것이다. 얼핏 자연스러워 보이지만, 만약 알림을 만든 뒤 같은 트랜잭션의 뒤쪽 로직에서 예외가 터져 전체 트랜잭션이 롤백되면 어떻게 될까? 클라이언트의 화면에는 이미 알림 배지가 떴는데, 정작 알림함을 열어 보면 DB에는 아무 데이터도 없는 유령 알림이 만들어진다.

두 번째 문제는 수평 확장과 함께 찾아온다. SSE 연결 객체인 `SseEmitter`는 네트워크 소켓을 붙잡고 있는 인메모리 상태라서 데이터베이스나 외부 캐시에 직렬화해 넣어 둘 수 없다. 사용자 A의 브라우저가 로드 밸런서를 거쳐 1번 서버와 SSE 연결을 맺고 있는데, 주문 결제나 재고 임박 이벤트는 2번 서버에서 처리되었다고 해 보자. 2번 서버가 자기 메모리의 `ConcurrentHashMap`을 아무리 뒤져 봐도 사용자 A의 연결은 존재하지 않으니 알림은 그 자리에서 조용히 증발한다.

결국 멀티 인스턴스에서도 흔들리지 않는 실시간 알림을 만들려면 먼저 단일 서버 안에서 **언제 무엇을 흘려보내고 끊어진 소켓을 어떻게 치울 것인지**부터 단단히 고정한 뒤, 서버와 서버 사이를 잇는 방송 경로를 얹어야 했다.

## 본문 대신 식별자만 흘려보내기

멀티 인스턴스 브로커를 붙이기 전에 먼저 결정한 원칙은 SSE 스트림에 알림의 제목이나 본문 전체를 싣지 않는다는 점이었다.

```java
@Transactional
public Long execute(final CreateNotificationCommand command) {
    final Long id = notificationRepository.save(
        new Notification(command.userId(), command.title(), command.body())
    ).id();
    eventPublisher.publishEvent(new NotificationCreatedEvent(command.userId(), id));
    return id;
}
```

알림이 저장되면 애플리케이션 내부 이벤트에는 오직 `userId`와 `notificationId` 두 값만 담는다. 그리고 최종적으로 브라우저에 닿는 SSE 이벤트 역시 본문 없이 식별자만 전달한다.

> 실시간 채널은 가벼운 깨우기 신호만 나르고, 데이터의 단일 진실 원천은 데이터베이스에 남겨 둔다.

이렇게 역할을 나누면 두 가지 이점이 생긴다. 첫째로 뒤이어 붙일 Redis 브로드캐스트 채널에 민감한 개인 알림 문구나 무거운 JSON 페이로드를 태우지 않아도 된다. 둘째로 알림의 읽음 여부나 최신 목록 상태를 두 군데서 따로 맞출 필요가 없다. 클라이언트는 `notificationId` 신호가 오면 기존에 쓰던 인증된 알림 목록 API를 한 번 호출해 DB의 최신 상태를 그대로 그려 주기만 하면 된다.

이와 함께 긴 연결을 유지하는 `SseEmitter`의 수명 관리도 한 곳으로 모았다. 연결마다 180초 타임아웃을 걸고, 정상 종료(`onCompletion`)·타임아웃(`onTimeout`)·오류(`onError`) 어느 콜백이 먼저 불리더라도 `AtomicBoolean` 가드를 통해 메모리 맵에서 단 한 번만 깔끔하게 제거되도록 맞췄다. 연결 직후에는 `connected` 초기 이벤트를 보내 프록시와 브라우저가 스트림 개통을 즉시 확인하게 하고, 주기적으로 빈 주석 프레임(`heartbeat`)을 흘려보내다가 `IOException`이 감지되면 이미 죽은 유령 소켓을 그 자리에서 닫아 메모리 누수를 막았다.

## 방송은 커밋이 끝난 뒤에 한다

단일 서버의 연결 수명과 커밋 경계가 정리되자 멀티 인스턴스 확장은 훨씬 명쾌해졌다. 로컬 메모리의 구독자를 직접 호출하던 자리에 **Redis Pub/Sub**을 끼워 넣어, 어느 서버에서 알림이 만들어지든 모든 서버가 똑같은 채널을 구독해 각자 들고 있는 클라이언트에게 전달하도록 바꿨다.

<figure class="bv-figure">
  <div class="bv-header">
    <p class="bv-title">멀티 인스턴스 SSE 실시간 알림 전달 및 재구독 복구 구조</p>
    <p class="bv-subtitle">DB 커밋 이후에만 알림 번호를 방송하고, 잠깐 끊겼던 서버는 재구독 직후 목록 재조회 신호를 보냅니다.</p>
  </div>
  <svg class="bv-svg" viewBox="0 0 760 368" role="img" aria-label="1번 알림 생성 서버가 DB 커밋 확정 후에만 Redis Pub/Sub으로 알림 ID를 방송하면, 2번 모든 서버가 구독해 연결된 브라우저에 전달하고, 3번 단절 복구 시 sync_required 신호로 목록 재조회를 유도하는 아키텍처 다이어그램">
    <!-- Top: Instance 2 & MySQL (Badge 1) -->
    <rect x="20" y="16" width="336" height="104" rx="14" fill="var(--bv-group)" stroke="var(--bv-border)" />
    <circle cx="32" cy="16" r="11" fill="var(--bv-good)" />
    <text x="32" y="20" text-anchor="middle" fill="#ffffff" font-size="11" font-weight="700">1</text>
    <text x="50" y="40" fill="var(--bv-muted)" font-size="12" font-weight="600">2번 서버 (알림을 만든 서버)</text>
    <rect x="38" y="54" width="142" height="50" rx="10" fill="var(--bv-node)" stroke="var(--bv-border)" />
    <text x="109" y="76" text-anchor="middle" fill="var(--bv-ink)" font-size="12" font-weight="600">알림 DB 저장</text>
    <text x="109" y="94" text-anchor="middle" fill="var(--bv-muted)" font-size="11">원본 데이터 영구 기록</text>
    <rect x="196" y="54" width="142" height="50" rx="10" fill="var(--bv-node)" stroke="var(--bv-border)" />
    <text x="267" y="76" text-anchor="middle" fill="var(--bv-ink)" font-size="12" font-weight="600">커밋 확정 뒤 발행</text>
    <text x="267" y="94" text-anchor="middle" fill="var(--bv-muted)" font-size="11">롤백되면 방송 안 함</text>

    <!-- Arrow Instance 2 -> Redis -->
    <line x1="362" y1="79" x2="418" y2="79" stroke="var(--bv-muted)" stroke-width="2" stroke-dasharray="2 5" stroke-linecap="round" />
    <text x="390" y="68" text-anchor="middle" fill="var(--bv-muted)" font-size="11" font-weight="600">방송</text>

    <!-- Top Right: Redis Pub/Sub (Primary Highlight) -->
    <rect x="424" y="16" width="316" height="104" rx="14" fill="var(--bv-good-tint)" stroke="var(--bv-good-border)" />
    <text x="442" y="40" fill="var(--bv-good-ink)" font-size="12" font-weight="600">Redis Pub/Sub 방송 채널</text>
    <rect x="442" y="54" width="280" height="50" rx="10" fill="var(--bv-node)" stroke="var(--bv-good-border)" />
    <text x="582" y="76" text-anchor="middle" fill="var(--bv-good-ink)" font-size="12.5" font-weight="600">book:notification:created</text>
    <text x="582" y="94" text-anchor="middle" fill="var(--bv-muted)" font-size="11.5">전달값: userId:notificationId (본문 없음)</text>

    <!-- Fan-out arrows -->
    <line x1="510" y1="126" x2="210" y2="182" stroke="var(--bv-muted)" stroke-width="2" stroke-dasharray="2 5" stroke-linecap="round" />
    <line x1="650" y1="126" x2="570" y2="182" stroke="var(--bv-muted)" stroke-width="2" stroke-dasharray="2 5" stroke-linecap="round" />
    <rect x="256" y="141" width="248" height="24" rx="12" fill="var(--bv-surface)" />
    <text x="380" y="157" text-anchor="middle" fill="var(--bv-muted)" font-size="12" font-weight="600">모든 서버가 동시에 수신 (팬아웃)</text>

    <!-- Bottom Left: Instance 1 (User A SSE) (Badge 2) -->
    <rect x="20" y="188" width="346" height="114" rx="14" fill="var(--bv-group)" stroke="var(--bv-border)" />
    <circle cx="32" cy="188" r="11" fill="var(--bv-good)" />
    <text x="32" y="192" text-anchor="middle" fill="#ffffff" font-size="11" font-weight="700">2</text>
    <text x="50" y="212" fill="var(--bv-muted)" font-size="12" font-weight="600">1번 서버 (사용자 A 브라우저가 붙어 있는 서버)</text>
    <rect x="38" y="226" width="146" height="58" rx="10" fill="var(--bv-node)" stroke="var(--bv-border)" />
    <text x="111" y="250" text-anchor="middle" fill="var(--bv-ink)" font-size="12" font-weight="600">내 메모리 연결 확인</text>
    <text x="111" y="268" text-anchor="middle" fill="var(--bv-muted)" font-size="11">연결된 소켓이 있으면 전달</text>
    <rect x="200" y="226" width="148" height="58" rx="10" fill="var(--bv-good-tint)" stroke="var(--bv-good-border)" />
    <text x="274" y="250" text-anchor="middle" fill="var(--bv-good-ink)" font-size="12" font-weight="600">사용자 A에게 즉시 전송</text>
    <text x="274" y="268" text-anchor="middle" fill="var(--bv-good-ink)" font-size="11">알림 번호 수신 → 목록 조회</text>

    <!-- Bottom Right: Reconnect / Sync Recovery (Badge 3) -->
    <rect x="394" y="188" width="346" height="114" rx="14" fill="var(--bv-group)" stroke="var(--bv-border)" />
    <circle cx="406" cy="188" r="11" fill="var(--bv-good)" />
    <text x="406" y="192" text-anchor="middle" fill="#ffffff" font-size="11" font-weight="700">3</text>
    <text x="424" y="212" fill="var(--bv-muted)" font-size="12" font-weight="600">Redis 연결이 잠깐 끊겼다가 돌아왔을 때</text>
    <rect x="412" y="226" width="146" height="58" rx="10" fill="var(--bv-bad-tint)" stroke="var(--bv-bad-border)" />
    <text x="485" y="250" text-anchor="middle" fill="var(--bv-bad-ink)" font-size="12" font-weight="600">구독 끊김 구간</text>
    <text x="485" y="268" text-anchor="middle" fill="var(--bv-muted)" font-size="11">5초마다 다시 연결 시도</text>
    <rect x="574" y="226" width="148" height="58" rx="10" fill="var(--bv-node)" stroke="var(--bv-border)" />
    <text x="648" y="250" text-anchor="middle" fill="var(--bv-ink)" font-size="12" font-weight="600">재동기화 신호 전송</text>
    <text x="648" y="268" text-anchor="middle" fill="var(--bv-muted)" font-size="11">밀린 알림 한 번에 끌어옴</text>

    <!-- Bottom Guard Banner -->
    <rect x="20" y="316" width="720" height="38" rx="10" fill="var(--bv-bad-tint)" stroke="var(--bv-bad-border)" />
    <text x="380" y="340" text-anchor="middle" fill="var(--bv-bad-ink)" font-size="12.5" font-weight="600">Blocked · DB 롤백 시 유령 알림 원천 차단 / Redis 장애 시에도 주문·알림 DB 저장은 실패하지 않도록 격리</text>
  </svg>
</figure>

발행 시점은 `@TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)`으로 못 박았다. 앞선 주문이나 알림 저장 트랜잭션이 MySQL에 완전히 커밋된 뒤에야 `book:notification:created` 채널로 `userId:notificationId` 문자열이 방송된다(①). 채널을 동시에 구독(팬아웃)하고 있던 모든 서버는 각자 자기 메모리에 해당 사용자의 브라우저가 붙어 있는지 확인해 즉시 전달하고(②), 만약 트랜잭션이 롤백되면 리스너 자체가 호출되지 않으므로 유령 알림은 원천적으로 차단된다.

```java
@TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)
public void publish(final NotificationCreatedEvent event) {
    metrics.counter("notification.saved").increment();
    try {
        final Long subscriberCount = redis.convertAndSend(
            CHANNEL,
            event.userId() + ":" + event.notificationId()
        );
        final String result = (subscriberCount == null || subscriberCount == 0) ? "no_subscribers" : "success";
        metrics.counter("notification.redis.publish", "result", result).increment();
    } catch (final RuntimeException exception) {
        metrics.counter("notification.redis.publish", "result", "failure").increment();
        log.atWarn()
            .addKeyValue("notificationId", event.notificationId())
            .addKeyValue("errorType", exception.getClass().getSimpleName())
            .log("[NOTIFICATION] 저장된 알림의 Redis 발행에 실패했습니다.");
    }
}
```

반대 방향의 격리도 마찬가지다. 알림은 이미 DB에 커밋되었는데 그 직후 Redis가 잠시 죽어 발행에 실패하더라도, 예외를 잡아 경고 로그와 실패 메트릭만 남기고 삼킨다. 부가 기능인 실시간 푸시가 흔들렸다는 이유로 이미 성공한 주문이나 알림 저장 응답까지 실패로 뒤집혀서는 안 되기 때문이다.

또한 알림을 만든 서버 자신도 '내 메모리에 사용자가 있으면 바로 쏘고 없으면 Redis로 보낸다' 같은 분기를 두지 않았다. 발행 서버를 포함한 모든 인스턴스가 똑같이 Redis 채널을 구독해 각자 로컬 맵을 조회하도록 경로를 하나로 통일했다. 덕분에 서버가 한 대일 때와 여러 대일 때의 실행 경로가 완전히 같아졌다.[^1]

하지만 Redis Pub/Sub을 선택한 순간 반드시 답해야 하는 질문이 하나 남는다. Kafka나 Redis Streams와 달리 Pub/Sub은 메시지를 디스크나 메모리에 쌓아 두지 않는다. 만약 Redis 연결이 10초 동안 끊어졌다가 다시 붙으면, 그 10초 사이에 발행된 알림은 영영 사라지는 것 아닐까?

## 브로커가 끊긴 10초를 어떻게 메울까

메시지를 유실 없이 전달해야 한다고 생각하면 처음부터 Kafka나 Redis Streams 같은 영속 브로커를 떠올리기 쉽다. 하지만 한 발 물러나 생각해 보면, 우리 알림의 원본 데이터는 이미 MySQL 테이블에 안전하게 저장되어 있다. 브로커까지 데이터를 중복 보관할 필요는 없고, 단절이 끝난 직후 클라이언트에게 **"방금 연결이 잠깐 끊겼으니 목록 API를 다시 한 번 조회해 봐"**라고 알려 줄 수만 있으면 공백은 완벽히 메워진다.

```java
@Override
public void onChannelSubscribed(final byte[] channel, final long count) {
    metrics.counter("notification.redis.subscribed").increment();
    metrics.counter("notification.redis.sync_required").increment();
    subscribers.notifySyncRequired();
}
```

이를 위해 두 가지 복구 장치를 짝으로 두었다. 먼저 애플리케이션이 뜰 때 설령 Redis가 내려가 있더라도 서버 기동 자체가 실패하지 않도록 리스너 감독자(`NotificationRedisListenerSupervisor`)를 두어 백그라운드 데몬 스레드가 5초 간격으로 구독 연결을 재시도하게 했다. 그리고 구독이 처음 열리거나 단절 후 재구독에 성공해 `onChannelSubscribed` 콜백이 호출되는 즉시, 해당 서버에 붙어 있는 모든 SSE 클라이언트에게 `sync_required` 이벤트를 브로드캐스트한다.

브라우저는 이 신호를 받자마자 기존 알림 목록 조회 API를 한 번 호출해 단절 구간 동안 DB에 쌓인 새 알림을 한꺼번에 끌어온다(③). 브로커에 무거운 오프셋 관리와 컨슈머 그룹을 도입하지 않고도, 'DB 원본 저장 + 가벼운 Pub/Sub 방송 + 재구독 시 동기화 신호'라는 조합만으로 영속성 없는 브로커의 약점을 단정한 구조로 보완할 수 있었다.[^2]

다만 이 조합은 어디까지나 '브라우저 화면을 깨우는 알림'이기에 성립하는 해법이다. 결제 정산이나 재고 차감처럼 **받는 쪽 서버가 단 한 건의 메시지도 놓치지 않고 순서대로 처리해야 하는 백엔드 시스템 간 이벤트**에는 메시지를 보관하지 않는 Redis Pub/Sub을 쓰면 안 된다. 그때는 소비 위치를 기록하는 Kafka나 DB 아웃박스 테이블을 선택해야 한다.

## 마치며

실시간 알림 기능을 처음 설계할 때는 흔히 메시지를 얼마나 빠르게 밀어 넣을지에만 시선이 머문다. 하지만 서버가 두 대 이상으로 늘어나고 네트워크가 예고 없이 흔들리는 환경에 들어서면, 진짜 까다로운 질문은 속도가 아니라 경계에서 나온다. 트랜잭션이 롤백됐는데 알림만 먼저 나가지 않는가, 브로커가 잠깐 죽었을 때 본업 트랜잭션까지 휘말리지 않는가, 그리고 연결이 복구된 직후 빠진 조각을 어떻게 맞출 것인가.

실시간 푸시 파이프라인을 세울 때는 처음부터 가장 무거운 메시지 브로커를 고르기보다 데이터의 단일 진실 원천이 어디에 있는지부터 짚어 볼 필요가 있다. 원본이 이미 데이터베이스에 단단히 기록되고 있다면, 실시간 채널은 가벼운 깨우기 신호에만 집중시키고 재연결 순간의 동기화 규약을 분명히 세우는 것만으로도 시스템의 복잡도와 장애 반경을 크게 줄일 수 있다.

결국 분산 환경의 실시간 기능이란 단 한 번도 끊기지 않는 완벽한 파이프를 꿈꾸는 일이 아니라, 언제든 끊길 수 있음을 인정하고 다시 이어졌을 때 제자리를 찾아가는 복구 경로를 설계하는 일이다.

[^1]: 현재는 단일 채널(`book:notification:created`)로 모든 서버가 알림 ID를 받아 로컬 연결 맵을 확인한다. 서버 대수와 초당 알림 발생량이 지금보다 훨씬 커져 팬아웃 비용이 눈에 띄게 되면, 그때 사용자 ID 해시 기준으로 채널을 샤딩해 불필요한 수신을 줄일 수 있다.
[^2]: 물론 로드 밸런서(Nginx·ALB) 구간에서의 유휴 SSE 타임아웃 튜닝과 배포 시 기존 연결을 우아하게 비워 내는 드레이닝(Draining) 설정은 인프라 환경에 맞춰 별도로 조율해야 할 영역으로 남는다.
