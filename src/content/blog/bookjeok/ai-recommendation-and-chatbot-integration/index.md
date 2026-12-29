---
visible: true
title: "통제할 수 없는 외부 AI 서버와 연동하는 법"
description: "느리고 때때로 멈추며 식별자 규격마저 다른 외부 AI 서버로부터 서점 백엔드의 트랜잭션과 응답 속도를 격리한다."
heroImage: "./thumbnail.png"
date: 2026-11-10 16:44:20
tags:
  - AI
  - 아웃박스
  - ISBN
  - SSE
  - 챗봇
  - Spring
---

소프트웨어의 골치 아픈 문제는 대개 모듈 안쪽이 아니라 서로 다른 두 시스템이 맞닿는 경계에서 터진다. 우리가 운영하던 서점 백엔드에 외부 AI 서버를 붙여 개인화 도서 추천과 쇼핑 챗봇을 연동했을 때도 그랬다.

백엔드 데이터베이스 안에서는 당연하게 통하던 가정들이 외부 AI 서버 앞에서는 하나도 통하지 않았다. AI 서버는 DB 쿼리보다 훨씬 느렸고, 우리 트랜잭션과 무관하게 언제든 일시 장애를 겪을 수 있었으며, 도서를 가리키는 이름표조차 우리의 내부 PK가 아닌 `ISBN-13`을 쓰고 있었다.

처음 기능을 이어 붙였을 때 드러난 세 가지 균열—**AI 서버가 멈췄을 때 증발하는 온보딩 취향 프로필**, **오염된 ISBN 데이터로 엉뚱한 책이 매핑될 위험**, **답변이 다 만들어질 때까지 얼어붙은 듯 보이는 챗봇 말풍선**—은 겉모습만 다를 뿐 모두 하나의 질문으로 수렴했다. 외부 시스템의 실패와 오염, 그리고 지연을 어떻게 경계 바깥에 가두어 둘 것인가?

## 멈춘 AI 서버에 삼켜진 취향

첫 번째 균열은 회원가입 직후 사용자가 관심 장르와 취향을 고르는 온보딩 화면에서 나타났다. 사용자의 취향 응답을 우리 MySQL에 저장하는 일은 수 밀리초면 끝나는 로컬 트랜잭션이지만, 그 취향을 바탕으로 AI 서버의 추천 프로필을 갱신하는 일은 네트워크 너머의 HTTP 호출이다.

만약 온보딩 API 안에서 AI 서버를 동기로 호출하면 AI 서버가 느려질 때마다 회원가입 완료 버튼까지 함께 멈춰 선다. 그렇다고 실패했을 때 경고 로그만 한 줄 남기고 사용자에게 성공 응답을 내려보내면, 나중에 AI 서버가 정상으로 돌아와도 **그사이 누구의 프로필이 누락되었는지 아무도 알 수 없는 상태**가 방치된다.

이를 해결하기 위해 온보딩 트랜잭션 안에서는 외부 HTTP 호출을 아예 걷어내고, 외부로 보낼 작업을 먼저 내 DB 테이블에 할 일 목록으로 함께 적어 두는 **아웃박스(Outbox)** 작업 행만 남기도록 바꿨다.

```java
@UseCase
@RequiredArgsConstructor
public class RequestProfileSyncUseCase {
    private final ProfileSyncJobRepositoryPort profileJobs;
    private final Clock clock;

    @Transactional
    public void execute(final Long userId) {
        profileJobs.enqueue(userId, clock.instant());
    }
}
```

여기서 일반적인 이벤트 아웃박스와 다르게 설계한 지점이 하나 있다. 변경 이벤트를 시간순으로 차곡차곡 쌓는 대신 **사용자당 대기 작업을 단 1건으로 합친 것**이다. 연동 대상인 AI 프로필 API는 변경분만 더하는 `PATCH`가 아니라 현재 프로필 전체를 덮어쓰는 `PUT` 방식이었다. 사용자가 1분 동안 취향 태그를 다섯 번 고쳤더라도 앞선 네 번의 중간 상태를 굳이 순서대로 다 전송할 이유가 없다. 실행 시점의 가장 최신 프로필 한 번만 보내면 불필요한 외부 호출도 줄고 순서 역전 문제도 사라진다. (반대로 주문 결제 내역이나 포인트 차감 이벤트처럼 중간에 일어난 개별 사건 하나하나가 빠짐없이 전달되어야 하는 연동에서는 작업을 합치면 이력이 증발하므로 이 단일 병합 모델을 쓰면 안 된다.)

<figure class="bv-figure">
  <div class="bv-header">
    <p class="bv-title">온보딩 프로필 단일 작업 Outbox와 실행 시점 재검증</p>
    <p class="bv-subtitle">외부 HTTP 호출을 요청 트랜잭션 밖으로 분리하고, 비동기 전송 직전에 동의 상태와 최신 수정 번호를 다시 확인합니다.</p>
  </div>
  <svg class="bv-svg" viewBox="0 0 760 286" role="img" aria-label="1번 온보딩 요청 시 MySQL에 취향과 사용자당 1건의 Outbox 작업만 저장하고 즉시 응답한 뒤, 2번 비동기 워커가 동의·계정 상태와 수정 번호를 재확인해 AI 서버에 PUT으로 동기화하는 구조도">
    <!-- Left Group: Onboarding Request Transaction (Badge 1) -->
    <rect x="18" y="16" width="324" height="168" rx="14" fill="var(--bv-group)" stroke="var(--bv-border)" />
    <circle cx="30" cy="16" r="11" fill="var(--bv-good)" />
    <text x="30" y="20" text-anchor="middle" fill="#ffffff" font-size="11" font-weight="700">1</text>
    <text x="48" y="40" fill="var(--bv-muted)" font-size="12" font-weight="600">온보딩 요청 트랜잭션 (MySQL)</text>

    <rect x="36" y="52" width="288" height="54" rx="10" fill="var(--bv-node)" stroke="var(--bv-border)" />
    <text x="180" y="75" text-anchor="middle" fill="var(--bv-ink)" font-size="12.5" font-weight="600">취향 저장 + 할 일 1건으로 합치기</text>
    <text x="180" y="93" text-anchor="middle" fill="var(--bv-muted)" font-size="11">여러 번 고쳐도 대기 작업은 1건만 유지</text>

    <rect x="36" y="118" width="288" height="52" rx="10" fill="var(--bv-good-tint)" stroke="var(--bv-good-border)" />
    <text x="180" y="140" text-anchor="middle" fill="var(--bv-good-ink)" font-size="12.5" font-weight="600">즉시 완료 응답 (외부 호출 분리)</text>
    <text x="180" y="158" text-anchor="middle" fill="var(--bv-good-ink)" font-size="11">AI 서버가 멈춰도 회원가입은 막히지 않는다</text>

    <!-- Connector -->
    <line x1="348" y1="79" x2="404" y2="79" stroke="var(--bv-muted)" stroke-width="2" stroke-dasharray="2 5" stroke-linecap="round" />
    <text x="376" y="67" text-anchor="middle" fill="var(--bv-muted)" font-size="11" font-weight="600">뒤에서 읽기</text>

    <!-- Right Group: Async Worker & AI Server (Badge 2) -->
    <rect x="410" y="16" width="332" height="168" rx="14" fill="var(--bv-group)" stroke="var(--bv-border)" />
    <circle cx="422" cy="16" r="11" fill="var(--bv-good)" />
    <text x="422" y="20" text-anchor="middle" fill="#ffffff" font-size="11" font-weight="700">2</text>
    <text x="440" y="40" fill="var(--bv-muted)" font-size="12" font-weight="600">비동기 워커 → 외부 AI 프로필 덮어쓰기</text>

    <rect x="428" y="52" width="296" height="54" rx="10" fill="var(--bv-node)" stroke="var(--bv-border)" />
    <text x="576" y="75" text-anchor="middle" fill="var(--bv-ink)" font-size="12.5" font-weight="600">동의·계정 다시 확인 후 최신본 전송</text>
    <text x="576" y="93" text-anchor="middle" fill="var(--bv-muted)" font-size="11">중간 수정은 건너뛰고 가장 최신 상태만 보낸다</text>

    <rect x="428" y="118" width="296" height="52" rx="10" fill="var(--bv-node)" stroke="var(--bv-border)" />
    <text x="576" y="140" text-anchor="middle" fill="var(--bv-ink)" font-size="12.5" font-weight="600">수정 번호가 그대로일 때만 완료 도장</text>
    <text x="576" y="158" text-anchor="middle" fill="var(--bv-muted)" font-size="11">보내는 도중 새로 고친 내용이 묻히지 않게 보호</text>

    <!-- Bottom Guard Row -->
    <rect x="18" y="200" width="352" height="68" rx="12" fill="var(--bv-bad-tint)" stroke="var(--bv-bad-border)" />
    <text x="194" y="228" text-anchor="middle" fill="var(--bv-bad-ink)" font-size="12" font-weight="600">Blocked · 기다리는 동안 동의 철회 · 탈퇴</text>
    <text x="194" y="248" text-anchor="middle" fill="var(--bv-muted)" font-size="11">보내기 직전 재확인으로 외부 전송 즉시 중단</text>

    <rect x="390" y="200" width="352" height="68" rx="12" fill="var(--bv-node)" stroke="var(--bv-border)" />
    <text x="566" y="228" text-anchor="middle" fill="var(--bv-ink)" font-size="12" font-weight="600">AI 서버가 아플 때는 간격을 넓혀 재시도</text>
    <text x="566" y="248" text-anchor="middle" fill="var(--bv-muted)" font-size="11">30초 → 최대 15분까지 늘려 가며 복구될 때까지 보관</text>
  </svg>
  <div class="bv-banner bv-banner--good">사용자당 단일 작업 병합(PUT 스냅샷)으로 중복 외부 호출과 이벤트 순서 역전 문제를 동시에 제거</div>
</figure>

요청 스레드는 내 DB에 취향과 대기 작업 1건만 적고 즉시 사용자에게 완료 응답을 돌려준다(①). 다만 실제 전송을 비동기 워커로 넘기는 순간(②) 꼭 다루어야 할 시간차의 함정이 생긴다.

> 비동기 작업을 예약한 시점의 상태와 실제로 실행하는 시점의 상태는 언제든 달라질 수 있다.

워커가 리비전(Revision) 1번 프로필을 읽어 AI 서버로 전송하는 바로 그 도중에, 사용자가 화면에서 취향을 다시 고쳐 리비전 2번이 기록될 수 있다. 이때 워커가 아무 확인 없이 작업을 '완료'로 덮어써 버리면 리비전 2번은 영영 전송되지 못하고 묻힌다. 그래서 완료 처리를 할 때는 반드시 처음 읽었던 리비전 번호와 현재 리비전이 일치할 때만 완료 도장을 찍도록 조건을 걸었다.

마찬가지로 작업을 예약할 당시에는 개인화 추천에 동의했던 사용자가, AI 서버 장애로 재시도 간격을 두 배씩 넓혀 가며(지수 백오프, 30초에서 최대 15분 간격) 기다리던 사이에 **개인화 동의를 철회하거나 탈퇴**했을 수도 있다. 그래서 비동기 워커는 외부 호출을 날리기 직전에 사용자의 현재 동의 여부와 계정 상태를 반드시 다시 확인한다.[^1]

## 내부 ID를 ISBN으로 번역하기

프로필 동기화 경계를 닫고 나니 두 번째 균열인 **식별자 불일치**가 기다리고 있었다. 서점 백엔드의 주문, 리뷰, 내 서재 기록은 모두 내부 대리키(`book_id`, `product_id`)로 엮여 있는 반면, 외부 도서 메타데이터로 학습된 AI 서버는 오직 국제 표준 도서 번호인 `ISBN-13`으로만 책을 주고받았다.

그렇다고 백엔드의 모든 외래키를 `ISBN`으로 뜯어고치는 것은 빈대 잡으려다 초가삼간을 태우는 일이다. 실제 운영 도서 카탈로그를 열어 보면 ISBN이 아예 비어 있는 옛날 책도 있고, 오타로 끝자리 검증 숫자(체크 디지트)가 깨진 값이나 서로 다른 두 상품에 같은 ISBN이 중복 입력된 오염 데이터도 섞여 있기 때문이다.

<figure class="bv-figure">
  <div class="bv-header">
    <p class="bv-title">내부 도서 ID와 외부 ISBN-13 연동 번역·격리 경계</p>
    <p class="bv-subtitle">내부 거래 도메인의 기본키는 그대로 지키고, AI 서버와 통신하는 경계에서만 1:1 검증 번역과 크기 예산을 강제합니다.</p>
  </div>
  <svg class="bv-svg" viewBox="0 0 760 248" role="img" aria-label="서점 백엔드의 내부 도서 ID와 외부 AI 서버의 ISBN-13 사이에서 체크 디지트와 1대1 매핑, 4KB 및 64KiB 요청 예산을 검증하고 오염된 ISBN 도서를 연동 대상에서만 격리하는 경계 다이어그램">
    <!-- Left: Backend Domain -->
    <rect x="18" y="14" width="212" height="156" rx="14" fill="var(--bv-group)" stroke="var(--bv-border)" />
    <text x="36" y="38" fill="var(--bv-muted)" font-size="12" font-weight="600">서점 백엔드 도메인</text>
    <rect x="34" y="50" width="180" height="48" rx="10" fill="var(--bv-node)" stroke="var(--bv-border)" />
    <text x="124" y="71" text-anchor="middle" fill="var(--bv-ink)" font-size="12" font-weight="600">내부 식별자 (book_id)</text>
    <text x="124" y="88" text-anchor="middle" fill="var(--bv-muted)" font-size="11">주문 · 리뷰 · 내 서재 외래키</text>
    <rect x="34" y="108" width="180" height="48" rx="10" fill="var(--bv-node)" stroke="var(--bv-border)" />
    <text x="124" y="129" text-anchor="middle" fill="var(--bv-ink)" font-size="12" font-weight="600">실시간 재고 · 판매 상태</text>
    <text x="124" y="146" text-anchor="middle" fill="var(--bv-muted)" font-size="11">추천 수신 후 판매 가능 재계산</text>

    <line x1="236" y1="92" x2="266" y2="92" stroke="var(--bv-muted)" stroke-width="2" stroke-dasharray="2 5" stroke-linecap="round" />

    <!-- Center: Translation Boundary -->
    <rect x="272" y="14" width="232" height="156" rx="14" fill="var(--bv-good-tint)" stroke="var(--bv-good-border)" />
    <text x="290" y="38" fill="var(--bv-good-ink)" font-size="12" font-weight="600">ISBN-13 번역 · 예산 경계</text>
    <rect x="288" y="50" width="200" height="48" rx="10" fill="var(--bv-node)" stroke="var(--bv-good-border)" />
    <text x="388" y="71" text-anchor="middle" fill="var(--bv-good-ink)" font-size="12" font-weight="600">978/979 체크 디지트 · 1:1 매핑</text>
    <text x="388" y="88" text-anchor="middle" fill="var(--bv-muted)" font-size="11">정확히 한 권에만 대응할 때 허용</text>
    <rect x="288" y="108" width="200" height="48" rx="10" fill="var(--bv-node)" stroke="var(--bv-good-border)" />
    <text x="388" y="129" text-anchor="middle" fill="var(--bv-good-ink)" font-size="12" font-weight="600">GET 4KB · POST 64KiB 예산</text>
    <text x="388" y="146" text-anchor="middle" fill="var(--bv-muted)" font-size="11">초과 시 오래된 이력부터 절삭</text>

    <line x1="510" y1="92" x2="540" y2="92" stroke="var(--bv-muted)" stroke-width="2" stroke-dasharray="2 5" stroke-linecap="round" />

    <!-- Right: External AI Server -->
    <rect x="546" y="14" width="196" height="156" rx="14" fill="var(--bv-group)" stroke="var(--bv-border)" />
    <text x="564" y="38" fill="var(--bv-muted)" font-size="12" font-weight="600">외부 AI 서버</text>
    <rect x="562" y="50" width="164" height="48" rx="10" fill="var(--bv-node)" stroke="var(--bv-border)" />
    <text x="644" y="71" text-anchor="middle" fill="var(--bv-ink)" font-size="12" font-weight="600">ISBN-13 전용 규격</text>
    <text x="644" y="88" text-anchor="middle" fill="var(--bv-muted)" font-size="11">추천 피드 · 쇼핑 챗봇</text>
    <rect x="562" y="108" width="164" height="48" rx="10" fill="var(--bv-node)" stroke="var(--bv-border)" />
    <text x="644" y="129" text-anchor="middle" fill="var(--bv-ink)" font-size="12" font-weight="600">최근 취향 우선 반영</text>
    <text x="644" y="146" text-anchor="middle" fill="var(--bv-muted)" font-size="11">번역 불가 시 일반 모드 폴백</text>

    <!-- Bottom Guard -->
    <rect x="18" y="186" width="724" height="48" rx="12" fill="var(--bv-bad-tint)" stroke="var(--bv-bad-border)" />
    <text x="380" y="215" text-anchor="middle" fill="var(--bv-bad-ink)" font-size="12" font-weight="600">Blocked · ISBN 누락 · 체크 디지트 오류 · 중복 입력 도서는 카탈로그에서 유지하되 AI 연동 대상에서만 격리</text>
  </svg>
</figure>

그래서 내부 도메인과 거래 기록은 기존 내부 ID를 그대로 지키고, **오직 AI 서버와 대화를 나누는 연동 경계에서만 양방향 번역을 수행**하기로 선을 그었다. 품절 여부나 판매 가능 상태 역시 AI 서버가 기억하는 낡은 메타데이터를 믿지 않고, 추천 목록을 받은 뒤 우리 백엔드의 실시간 재고 기준으로 다시 계산한다.

```java
public static Optional<String> normalize(final String value) {
    if (value == null) {
        return Optional.empty();
    }
    final String isbn13 = value.replace("-", "").replace(" ", "");
    if (!isbn13.matches("97[89][0-9]{10}")) {
        return Optional.empty();
    }
    int sum = 0;
    for (int index = 0; index < isbn13.length(); index++) {
        final int digit = isbn13.charAt(index) - '0';
        sum += (index % 2 == 0) ? digit : digit * 3;
    }
    return (sum % 10 == 0) ? Optional.of(isbn13) : Optional.empty();
}
```

번역표에 올라갈 자격도 까다롭게 제한했다. 하이픈과 공백을 걷어낸 뒤 `978` 또는 `979`로 시작하는 13자리 숫자인지, 가중치 합(`1·3` 교차 합산) 체크 디지트 검증을 통과하는지 확인하고, 무엇보다 **내부 도서 ID 하나와 정확히 1:1로만 대응하는 ISBN**만 번역을 허용했다. 형식이 깨졌거나 두 권 이상에 중복된 도서는 카탈로그에서 지우지는 않되 AI 연동 대상에서만 조용히 격리한다. 어설픈 변환이 조용히 성공해 사용자가 읽지도 않은 엉뚱한 책이 구매 이력으로 넘어가는 것보다, 확실한 데이터만 건네는 편이 훨씬 안전하기 때문이다.

여기에 시간의 흐름에 따른 **요청 크기 예산**도 함께 걸었다. 독서가 취미인 회원의 구매·서재 이력은 해가 갈수록 수백, 수천 권으로 불어난다. 이를 아무 제한 없이 쿼리스트링이나 본문에 다 붙여 보내면 어느 날 갑자기 URL 길이 제한이나 본문 한도에 걸려 추천 피드 전체가 깨진다. 그래서 `GET` 추천 피드는 인코딩된 URL 기준 **4,096바이트**(페이징 커서 자리 사전 확보), `POST` 쇼핑 챗봇은 JSON 본문 기준 **64KiB**를 상한선으로 두고, 예산을 넘기면 오래된 이력부터 잘라 최근 취향이 우선 반영되도록 만들었다. 만약 장바구니 기반 대화를 요청했는데 장바구니 안에 ISBN으로 번역할 수 없는 도서가 섞여 있다면, 일부만 아는 척 대답해 혼란을 주는 대신 해당 턴을 일반 추천 모드로 안전하게 낮추어 응답한다.

## 미리보기는 빠르게, 확정은 저장 뒤에

마지막 세 번째 균열은 쇼핑 챗봇의 체감 대기 시간이었다. 거대 언어 모델(LLM)이 답변 전체를 생성하고 백엔드가 추천 도서 검증과 DB 대화 저장까지 마친 뒤에야 단일 JSON 응답을 내려주니, 답변이 조금만 길어져도 사용자는 몇 초 동안 멈춰 있는 빈 말풍선만 바라보며 '먹통이 됐나?' 하고 화면을 이탈했다.

이를 풀기 위해 기존 메시지 전송 엔드포인트의 JSON 계약을 그대로 유지한 채, 클라이언트가 `Accept: text/event-stream` 헤더를 보낼 때만 SSE 스트림을 열어 답변 조각을 실시간으로 흘려보내도록 확장했다. 질문 한 번에 서버가 답변 조각을 단방향으로 이어 보내는 흐름이므로 양방향 WebSocket을 새로 여는 것보다 기존 HTTP 인증과 인프라를 그대로 타는 SSE가 훨씬 간결했다.

<figure class="bv-figure">
  <div class="bv-header">
    <p class="bv-title">챗봇 SSE 스트리밍: 미리보기(delta)와 DB 저장 후 확정(done) 분리</p>
    <p class="bv-subtitle">글자 조각은 즉시 흘려보내 체감 대기를 줄이고, 최종 완료 신호는 MySQL 커밋 이후에만 발행합니다.</p>
  </div>
  <svg class="bv-svg" viewBox="0 0 760 266" role="img" aria-label="외부 LLM 스트림에서 delta 이벤트는 미리보기로 즉시 전송하되 큐 적체 시 생략 가능하고, 전체 검증과 MySQL 커밋이 끝난 뒤에만 done 확정 이벤트를 보내며 브라우저 연결이 먼저 끊겨도 서버 저장은 완주하는 다이어그램">
    <!-- Left: Upstream AI Stream -->
    <rect x="18" y="16" width="176" height="154" rx="14" fill="var(--bv-group)" stroke="var(--bv-border)" />
    <text x="106" y="44" text-anchor="middle" fill="var(--bv-muted)" font-size="12" font-weight="600">외부 LLM 스트림 수신</text>
    <rect x="32" y="58" width="148" height="96" rx="10" fill="var(--bv-node)" stroke="var(--bv-border)" />
    <text x="106" y="88" text-anchor="middle" fill="var(--bv-ink)" font-size="12" font-weight="600">스트림 크기 상한 가드</text>
    <text x="106" y="109" text-anchor="middle" fill="var(--bv-muted)" font-size="11">단건 64KiB 상한</text>
    <text x="106" y="127" text-anchor="middle" fill="var(--bv-muted)" font-size="11">전체 256KiB 상한</text>

    <!-- Track 1: Preview delta -->
    <path d="M200 72 L232 50" fill="none" stroke="var(--bv-muted)" stroke-width="2" stroke-dasharray="2 5" stroke-linecap="round" />
    <rect x="238" y="16" width="242" height="68" rx="12" fill="var(--bv-node)" stroke="var(--bv-border)" />
    <text x="359" y="43" text-anchor="middle" fill="var(--bv-ink)" font-size="12.5" font-weight="600">1. delta 이벤트 (실시간 미리보기)</text>
    <text x="359" y="63" text-anchor="middle" fill="var(--bv-muted)" font-size="11">큐(&gt;8) 적체 시 중간 조각 생략 허용</text>

    <line x1="486" y1="50" x2="514" y2="50" stroke="var(--bv-muted)" stroke-width="2" stroke-dasharray="2 5" stroke-linecap="round" />

    <rect x="520" y="16" width="222" height="68" rx="12" fill="var(--bv-node)" stroke="var(--bv-border)" />
    <text x="631" y="43" text-anchor="middle" fill="var(--bv-ink)" font-size="12.5" font-weight="600">말풍선 즉시 렌더링</text>
    <text x="631" y="63" text-anchor="middle" fill="var(--bv-muted)" font-size="11">X-Accel-Buffering: no 무버퍼</text>

    <!-- Track 2: Commit then done -->
    <path d="M200 114 L232 136" fill="none" stroke="var(--bv-good)" stroke-width="2" stroke-dasharray="2 5" stroke-linecap="round" />
    <rect x="238" y="102" width="242" height="68" rx="12" fill="var(--bv-good-tint)" stroke="var(--bv-good-border)" />
    <text x="359" y="129" text-anchor="middle" fill="var(--bv-good-ink)" font-size="12.5" font-weight="700">2. 도서 검증 + MySQL 커밋</text>
    <text x="359" y="149" text-anchor="middle" fill="var(--bv-good-ink)" font-size="11">대화 이력 영구 저장 확정 후 진행</text>

    <line x1="486" y1="136" x2="514" y2="136" stroke="var(--bv-good)" stroke-width="2" stroke-dasharray="2 5" stroke-linecap="round" />

    <rect x="520" y="102" width="222" height="68" rx="12" fill="var(--bv-good-tint)" stroke="var(--bv-good-border)" />
    <text x="631" y="129" text-anchor="middle" fill="var(--bv-good-ink)" font-size="12.5" font-weight="700">done 이벤트 (최종 정답 확정)</text>
    <text x="631" y="149" text-anchor="middle" fill="var(--bv-good-ink)" font-size="11">메시지 ID 부여 · 새로고침 정합성 보장</text>

    <!-- Bottom Lifecycle Separation -->
    <rect x="18" y="188" width="724" height="64" rx="12" fill="var(--bv-group)" stroke="var(--bv-border)" />
    <rect x="34" y="202" width="198" height="36" rx="8" fill="var(--bv-bad-tint)" stroke="var(--bv-bad-border)" />
    <text x="133" y="225" text-anchor="middle" fill="var(--bv-bad-ink)" font-size="11.5" font-weight="600">브라우저 탭 종료 · SSE 단절</text>
    <line x1="240" y1="220" x2="268" y2="220" stroke="var(--bv-muted)" stroke-width="2" stroke-dasharray="2 5" stroke-linecap="round" />
    <text x="504" y="216" text-anchor="middle" fill="var(--bv-ink)" font-size="12" font-weight="600">클라이언트 소켓 쓰기만 중단하고, 업스트림 수신과 MySQL 저장은 끝까지 완주</text>
    <text x="504" y="236" text-anchor="middle" fill="var(--bv-muted)" font-size="11">이미 생성 비용을 치른 답변이 증발해 재방문 시 질문만 남는 불일치 방지</text>
  </svg>
</figure>

스트리밍을 설계할 때 가장 공들인 원칙은 **`delta`는 어디까지나 미리보기이고, 진짜 정답은 `done` 하나뿐**이라는 역할 분리였다.

AI가 생성 중인 글자 조각들은 `delta` 이벤트에 실어 도착하는 즉시 화면 말풍선을 채운다. 하지만 모든 생성이 끝났다고 해서 곧바로 완료 신호를 보내지는 않는다. 백엔드가 전체 응답과 추천 도서 목록을 검증하고 **MySQL에 대화 이력을 완전히 커밋한 뒤에야** 비로소 최종 확정 데이터와 메시지 ID를 담은 `done` 이벤트를 내려보낸다. 만약 DB 저장 전에 `done`부터 보내 버리면, 화면에서는 분명 답변을 다 읽었는데 새로고침을 누르는 순간 방금 나눈 대화가 감쪽같이 사라지는 불일치가 생기기 때문이다.

운영 환경의 스트리밍에는 눈에 잘 띄지 않는 복병들도 숨어 있다. 앞단의 리버스 프록시(Nginx 등)가 작은 SSE 조각들을 버퍼에 모아 두었다가 한꺼번에 쏟아 내지 못하도록 `X-Accel-Buffering: no` 헤더와 압축 제외 설정을 명시했고, 외부 AI 서버가 비정상적으로 거대한 스트림을 뿜어 백엔드 메모리를 잠식하지 못하도록 이벤트 1건당 `64KiB`, 전체 응답 `256KiB`의 상한을 걸었다. 또한 전송 큐가 8개를 넘어 밀리기 시작하면 중간 미리보기인 `delta` 조각은 과감히 건너뛰어 마지막 확정 신호인 `done`이 들어갈 자리를 지켰다.

만약 답변이 한창 흘러가는 도중에 사용자가 탭을 닫거나 뒤로 가기를 눌러 브라우저 쪽 SSE 연결이 먼저 끊어지면 어떻게 해야 할까? 이미 AI 서버에 비용을 치르고 생성이 시작된 답변을 버리면, 사용자가 잠시 뒤 채팅방에 다시 들어왔을 때 자기 질문만 덩그러니 남아 있게 된다. 그래서 클라이언트 소켓으로 쓰는 전송 작업만 조용히 멈출 뿐, 업스트림 수신과 최종 DB 저장은 끝까지 완주하도록 수명을 분리했다.

## 마치며

외부 시스템과 연동하는 코드를 짤 때는 흔히 상대 서버가 제시간에 깨끗한 데이터를 돌려주는 해피 패스(Happy Path)부터 그리기 쉽다. 하지만 내 통제권 밖에 있는 서버는 언제든 느려질 수 있고, 잠시 멈출 수 있으며, 우리가 기대한 규격과 다른 데이터를 건넬 수 있다.

그래서 연동 아키텍처의 핵심은 외부 시스템을 믿는 데 있지 않고, 우리 시스템의 경계에 명확한 완충 지대를 세우는 데 있다. 트랜잭션 경계에는 아웃박스와 실행 시점 재검증을 두어 유실과 시간차를 흡수하고, 데이터 경계에는 엄격한 체크 디지트 번역과 바이트 예산을 두어 오염을 격리하며, 응답 지연 경계에는 미리보기 스트림과 저장 후 확정 신호를 나누어 체감 속도와 정합성을 함께 챙기는 식이다.

결국 좋은 경계란 두 시스템을 단단히 묶어 놓는 접착제가 아니라, 한쪽이 흔들릴 때 다른 한쪽까지 함께 무너지지 않도록 충격을 걸러 내는 방파제에 가깝다.

[^1]: 아웃박스 전환으로 온보딩 완료 응답은 즉시 나가지만, AI 서버 장애 시 실제 추천 프로필이 반영되기까지는 최종 일관성(Eventual Consistency) 지연이 생긴다. 또한 일시적인 네트워크 장애와 영구적인 요청 오류를 더 세밀하게 구분해 재시도를 조기 중단하는 분류 체계는 운영 로그가 쌓이는 단계에 맞춰 고도화할 여지를 남겨 두었다.
