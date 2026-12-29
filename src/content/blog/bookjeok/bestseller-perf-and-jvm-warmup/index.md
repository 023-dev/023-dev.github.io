---
visible: true
title: "단 하나의 상품에 모든 트래픽이 몰린다면"
description: "482 TPS에서 멈춰 서던 상품 상세 조회를 14,826 TPS까지 끌어올리고 배포 직후 첫 10초의 지연까지 걷어내기."
heroImage: "./thumbnail.png"
date: 2026-12-27 21:37:23
tags:
  - 성능최적화
  - 캐시
  - Caffeine
  - Redis
  - JVM
  - Warm-up
---

얼마 전 [카카오톡 선물하기에서 '라부부(LABUBU)' 한정판 키링 판매에 20만 명이 몰리며 접속 지연이 빚어졌다는 기사](https://www.sedaily.com/article/14089772)를 읽었다. 평소 대규모 트래픽을 거뜬히 소화하는 플랫폼조차 전체 트래픽이 단 하나의 인기 상품으로 쏠리는 순간 예상치 못한 병목이 터져 나온다.

기사를 덮고 나니 자연스레 질문 하나가 떠올랐다. 만약 우리 서점 서비스에서도 베스트셀러 단 한 권이 갑자기 폭발적으로 팔려 나가며 모든 요청이 상품 상세 API(`GET /api/v1/products/{productId}`) 하나로 집중된다면 어디서부터 무너질까?

궁금증을 확인하기 위해 상품 100만 건이 들어 있는 로컬 환경(애플리케이션 컨테이너 3 vCPU 제한)을 꾸리고, 인기 1위 상품 하나에 k6 부하를 몰아넣어 보았다.[^1] 첫 성적표는 초라했다. 초당 1,000건 요청조차 버티지 못하고 **482 TPS**에서 커넥션 풀이 말라붙으며 **39,460건의 실패**가 쏟아졌다. 처음부터 온갖 캐시와 JVM 옵션을 한꺼번에 얹는 대신, 가장 크게 비명을 지르는 병목 하나를 지우고 부하를 한 단계씩 높여 다음 병목을 수면 위로 끌어올리는 방식으로 실험을 이어 갔다.

## 먼저 무너진 건 곁다리 조회였다

초당 200건이라는 가벼운 부하만 걸었는데도 p95 응답 시간이 831ms까지 치솟았다. 슬로 쿼리와 실행 계획을 열어 보니 정작 발목을 잡은 곳은 상품이나 도서 본문 테이블이 아니었다. 상세 화면 한구석에 '이 책에 적용 가능한 쿠폰'을 보여 주려고 함께 조회하던 `coupon_target` 테이블이 매 요청마다 풀스캔을 돌고 있었다.

<figure class="bv-figure">
  <div class="bv-header">
    <p class="bv-title">단일 핫키 상품 상세 조회: 계층별 병목 제거에 따른 처리량 추이</p>
    <p class="bv-subtitle">3 vCPU 제한 · 상품 100만 건 로컬 환경 단계별 k6 부하 실측 (TPS, 높을수록 좋음)</p>
  </div>
  <svg class="bv-svg" viewBox="0 0 760 296" role="img" aria-label="단일 인기 상품 핫키 부하에서 복합 인덱스만 있을 때 482 TPS에 머물던 처리량이 Redis 캐시 적용 시 1,377 TPS, L1 Caffeine 1초 캐시 적용 시 3,969 TPS, 재고 분리 및 필터·락·로깅 최적화 후 14,826 TPS까지 30.7배 상승한 막대 차트">
    <!-- Horizontal grid lines -->
    <g stroke="var(--bv-grid)" stroke-width="1">
      <line x1="76" y1="34" x2="724" y2="34" />
      <line x1="76" y1="84" x2="724" y2="84" />
      <line x1="76" y1="134" x2="724" y2="134" />
      <line x1="76" y1="184" x2="724" y2="184" />
      <line x1="76" y1="234" x2="724" y2="234" />
    </g>
    <!-- Y-axis labels -->
    <g fill="var(--bv-muted)" font-size="11.5" text-anchor="end">
      <text x="66" y="38">16,000</text>
      <text x="66" y="88">12,000</text>
      <text x="66" y="138">8,000</text>
      <text x="66" y="188">4,000</text>
      <text x="66" y="238">0</text>
    </g>

    <!-- Bar 1: 482 TPS -->
    <rect x="118" y="226" width="96" height="8" rx="3" fill="var(--bv-bad)" />
    <text x="166" y="216" text-anchor="middle" fill="var(--bv-bad-ink)" font-size="12.5" font-weight="700">482 TPS</text>
    <text x="166" y="256" text-anchor="middle" fill="var(--bv-ink)" font-size="12" font-weight="600">1. 복합 인덱스</text>
    <text x="166" y="274" text-anchor="middle" fill="var(--bv-muted)" font-size="11">DB 커넥션 풀 고갈</text>

    <!-- Bar 2: 1,377 TPS -->
    <rect x="274" y="217" width="96" height="17" rx="4" fill="var(--bv-muted)" opacity="0.45" />
    <text x="322" y="207" text-anchor="middle" fill="var(--bv-ink)" font-size="12.5" font-weight="600">1,377 TPS</text>
    <text x="322" y="256" text-anchor="middle" fill="var(--bv-ink)" font-size="12" font-weight="600">2. + Redis 1분 캐시</text>
    <text x="322" y="274" text-anchor="middle" fill="var(--bv-muted)" font-size="11">소켓 왕복 CPU 병목</text>

    <!-- Bar 3: 3,969 TPS -->
    <rect x="430" y="184" width="96" height="50" rx="5" fill="var(--bv-good)" opacity="0.42" />
    <text x="478" y="174" text-anchor="middle" fill="var(--bv-ink)" font-size="12.5" font-weight="600">3,969 TPS</text>
    <text x="478" y="256" text-anchor="middle" fill="var(--bv-ink)" font-size="12" font-weight="600">3. + L1 Caffeine 1초</text>
    <text x="478" y="274" text-anchor="middle" fill="var(--bv-muted)" font-size="11">요청당 CPU -66%</text>

    <!-- Bar 4: 14,826 TPS -->
    <rect x="586" y="49" width="96" height="185" rx="6" fill="var(--bv-good)" />
    <text x="634" y="37" text-anchor="middle" fill="var(--bv-good-ink)" font-size="13.5" font-weight="700">14,826 TPS (30.7×)</text>
    <text x="634" y="256" text-anchor="middle" fill="var(--bv-good-ink)" font-size="12" font-weight="700">4. + 재고 분리·락 제거</text>
    <text x="634" y="274" text-anchor="middle" fill="var(--bv-good-ink)" font-size="11">20초 피크 실패 0%</text>
  </svg>
  <div class="bv-banner bv-banner--good">100초 연속 부하 12,134 TPS (121만 건 실패 0%) · 요청당 CPU 시간 1,511µs → 239µs (-84%)</div>
</figure>

조회 조건인 `(target_type, target_id, deleted_at)` 순서에 맞춰 복합 인덱스를 하나 걸어 주자 스캔 행 수가 1,000행에서 1행으로 줄어들며 p95 응답 시간은 **831ms에서 19ms(-98%)**로 뚝 떨어졌다.

하지만 인덱스 하나로는 초당 1,000건 부하를 넘지 못했다. 풀스캔은 사라졌어도 요청 1건마다 `coupon_target` 두 번, `product_category` 한 번씩 나가는 짧은 `SELECT`가 17만 번 넘게 누적되자 DB 커넥션 풀이 순식간에 고갈됐다. 처리량은 482 req/s에 갇혔고 p95는 1,857ms까지 밀렸다. 쿠폰 적용 대상은 초 단위로 바뀌는 데이터가 아니므로, 상품·카테고리별 쿠폰 대상 목록을 Redis에 1분간 캐싱하고 Redis 장애나 역직렬화 오류가 나면 조용히 DB 조회로 폴백하도록 감쌌다. 그러자 175,327회에 달하던 DB `SELECT`가 단 14회로 줄어들며 1,000 req/s 구간을 에러 0건(p95 33ms)으로 통과했다.

목표 부하를 초당 5,000건으로 다섯 배 높이자 이번에는 병목이 DB에서 Redis로 옮겨 갔다. 똑같은 핫키 상품 하나를 1초에 5,000번 묻기 위해 매번 네트워크 소켓을 타고 Redis를 다녀오는 왕복 비용 자체가 3 vCPU를 대부분 태우고 있었다.

```java
@Override
public List<Long> getCouponIds(final Long productId, final Supplier<List<Long>> loader) {
    return couponIds.get(productId, (final Long key) -> loader.get());
}
```

Redis 앞단에 최종 활성 쿠폰 ID 목록을 딱 **1초**(최대 10,000건) 동안만 인스턴스 메모리에 쥐고 있는 Caffeine 로컬 캐시를 덧대었다. `Cache.get(key, loader)`가 기본으로 제공하는 프로세스 내 합승(Single-Flight, 같은 순간 몰린 수천 건 중 단 한 건만 뒷단을 읽고 나머지는 그 결과를 함께 받아 가는 방식) 덕분에 1초가 만료되는 찰나에도 뒤쪽 Redis 조회는 단 한 번만 일어난다. 딱 1초의 메모리 캐시만으로 초당 5,000건 구간의 처리량은 **1,377에서 3,969 req/s(2.9배)**로 뛰었고, 요청 한 건당 소모하던 CPU 시간은 1,511µs에서 517µs로 3분의 1이 되었다.

## 수명이 다른 데이터를 묶어 두면

곁다리 쿠폰 조회를 잠재우고 나니 이제 본체 격인 상품 상세 응답 자체의 구조가 눈에 들어왔다.

책의 제목, 저자, 소개글은 한 번 등록되면 거의 바뀌지 않는 정적인 데이터다. 반면 **남은 재고 수량(`stockQuantity`)은 누군가 주문할 때마다 실시간으로 바뀐다.** 이 둘을 하나의 JSON 응답에 묶어 놓으면, 변하지 않는 책 소개글까지 실시간 재고의 짧은 수명에 발목이 잡혀 캐시를 길게 가져갈 수 없다. 그래서 프론트엔드가 재고만 별도 경량 API(`/stock`)로 읽도록 먼저 배포해 하위 호환을 맞춘 뒤, 상품 상세 본문에서 재고 필드를 완전히 덜어냈다.

<figure class="bv-figure">
  <div class="bv-header">
    <p class="bv-title">최종 상품 상세 조회 파이프라인과 2계층 캐시 구조</p>
    <p class="bv-subtitle">변동이 잦은 재고는 경량 경로로 분리하고, 핫키 조회는 L1 로컬 메모리(1초)에서 흡수해 네트워크·DB 왕복을 걷어냅니다.</p>
  </div>
  <svg class="bv-svg" viewBox="0 0 760 258" role="img" aria-label="서블릿 필터·JVM 계층에서 1번 L1 Caffeine 1초 로컬 캐시가 초당 수천 건 조회를 메모리에서 흡수하고, L2 Redis와 MySQL 원본을 보호하며, 2번 실시간 재고는 별도 경량 API로 분리한 구조">
    <!-- Stage 1 -->
    <rect x="16" y="18" width="168" height="156" rx="12" fill="var(--bv-group)" stroke="var(--bv-border)" />
    <text x="100" y="44" text-anchor="middle" fill="var(--bv-ink)" font-size="12.5" font-weight="600">필터 · JVM 계층</text>
    <rect x="28" y="58" width="144" height="102" rx="9" fill="var(--bv-node)" stroke="var(--bv-border)" />
    <text x="100" y="84" text-anchor="middle" fill="var(--bv-ink)" font-size="11.5" font-weight="500">락 없는 요청 ID 생성</text>
    <text x="100" y="107" text-anchor="middle" fill="var(--bv-muted)" font-size="11">오류·지연만 비동기 로깅</text>
    <text x="100" y="129" text-anchor="middle" fill="var(--bv-muted)" font-size="11">불필요한 필터 측정 끔</text>
    <text x="100" y="148" text-anchor="middle" fill="var(--bv-muted)" font-size="10.5">객체 헤더 메모리 압축</text>

    <line x1="188" y1="96" x2="200" y2="96" stroke="var(--bv-muted)" stroke-width="2" stroke-dasharray="2 4" stroke-linecap="round" />

    <!-- Stage 2: L1 Caffeine (Badge 1) -->
    <rect x="204" y="18" width="168" height="156" rx="12" fill="var(--bv-good-tint)" stroke="var(--bv-good-border)" />
    <circle cx="216" cy="18" r="11" fill="var(--bv-good)" />
    <text x="216" y="22" text-anchor="middle" fill="#ffffff" font-size="11" font-weight="700">1</text>
    <text x="292" y="44" text-anchor="middle" fill="var(--bv-good-ink)" font-size="12.5" font-weight="700">L1 로컬 캐시 (1초)</text>
    <rect x="216" y="58" width="144" height="102" rx="9" fill="var(--bv-node)" stroke="var(--bv-good-border)" />
    <text x="288" y="84" text-anchor="middle" fill="var(--bv-good-ink)" font-size="11.5" font-weight="600">상품 상세 · 쿠폰 ID</text>
    <text x="288" y="107" text-anchor="middle" fill="var(--bv-muted)" font-size="11">수천 건을 메모리에서 즉시 응답</text>
    <text x="288" y="129" text-anchor="middle" fill="var(--bv-muted)" font-size="11">소켓 왕복 · 역직렬화 제거</text>
    <text x="288" y="148" text-anchor="middle" fill="var(--bv-good-ink)" font-size="10.5">만료 순간에도 1건만 뒷단 통과</text>

    <line x1="376" y1="96" x2="388" y2="96" stroke="var(--bv-muted)" stroke-width="2" stroke-dasharray="2 4" stroke-linecap="round" />

    <!-- Stage 3: L2 Redis -->
    <rect x="392" y="18" width="168" height="156" rx="12" fill="var(--bv-group)" stroke="var(--bv-border)" />
    <text x="476" y="44" text-anchor="middle" fill="var(--bv-ink)" font-size="12.5" font-weight="600">L2 공유 캐시 (Redis)</text>
    <rect x="404" y="58" width="144" height="102" rx="9" fill="var(--bv-node)" stroke="var(--bv-border)" />
    <text x="476" y="84" text-anchor="middle" fill="var(--bv-ink)" font-size="11.5" font-weight="500">상품 상세 (24시간)</text>
    <text x="476" y="107" text-anchor="middle" fill="var(--bv-muted)" font-size="11">쿠폰 대상 목록 (1분)</text>
    <text x="476" y="129" text-anchor="middle" fill="var(--bv-muted)" font-size="11">상품 수정 시 즉시 삭제</text>
    <text x="476" y="148" text-anchor="middle" fill="var(--bv-muted)" font-size="10.5">장애가 나도 조용히 DB로 우회</text>

    <line x1="564" y1="96" x2="576" y2="96" stroke="var(--bv-muted)" stroke-width="2" stroke-dasharray="2 4" stroke-linecap="round" />

    <!-- Stage 4: MySQL -->
    <rect x="580" y="18" width="164" height="156" rx="12" fill="var(--bv-group)" stroke="var(--bv-border)" />
    <text x="662" y="44" text-anchor="middle" fill="var(--bv-ink)" font-size="12.5" font-weight="600">MySQL 원본</text>
    <rect x="592" y="58" width="140" height="102" rx="9" fill="var(--bv-node)" stroke="var(--bv-border)" />
    <text x="662" y="84" text-anchor="middle" fill="var(--bv-ink)" font-size="11.5" font-weight="500">쿠폰 대상 복합 인덱스</text>
    <text x="662" y="107" text-anchor="middle" fill="var(--bv-muted)" font-size="11">스캔 1,000행 → 1행</text>
    <text x="662" y="129" text-anchor="middle" fill="var(--bv-muted)" font-size="11">조회 17.5만 → 14회</text>
    <text x="662" y="148" text-anchor="middle" fill="var(--bv-muted)" font-size="10.5">캐시가 비었을 때만 접근</text>

    <!-- Bottom Separation Note (Badge 2) -->
    <rect x="16" y="194" width="728" height="48" rx="10" fill="var(--bv-node)" stroke="var(--bv-good-border)" />
    <circle cx="28" cy="194" r="11" fill="var(--bv-good)" />
    <text x="28" y="198" text-anchor="middle" fill="#ffffff" font-size="11" font-weight="700">2</text>
    <text x="384" y="223" text-anchor="middle" fill="var(--bv-ink)" font-size="12" font-weight="500">수명 분리 · 시시각각 바뀌는 재고 수량은 상세 응답에서 덜어내 경량 /stock API와 결제 시점 DB 검증으로 분리</text>
  </svg>
</figure>

재고를 덜어낸 상품 상세 본문 앞단에도 쿠폰과 똑같이 **1초 TTL의 Caffeine 로컬 캐시**를 얹어 2계층 캐시 구조를 완성했다(①). 초당 수천 건씩 쏟아지는 동일 상품 조회에서 Redis 소켓 왕복과 JSON 역직렬화 비용마저 걷어내자 초당 5,000건 기준 요청당 CPU 시간은 356µs에서 241µs로 한 번 더 줄었다. 실시간 재고는 가벼운 `/stock` 경로와 실제 주문 시점의 DB 검증이 따로 맡는다(②).

물론 이 구조는 어디까지나 '짧은 시차를 허용할 수 있는 읽기 화면'에 맞는 해법이다. 관리자가 상품을 비활성화했을 때 다른 서버의 L1 캐시가 만료되기까지 최대 1초, 쿠폰 대상 목록은 L1(1초)과 L2(1분)가 겹칠 때 최대 61초까지 안내 표시가 늦어질 수 있다. 만약 포인트 잔액 조회나 실시간 좌석 배정처럼 단 1초라도 옛 값을 보여 주면 사고로 이어지는 경로라면 로컬 메모리 캐시를 앞단에 두는 방식은 맞지 않는다.

## I/O 뒤에 숨어 있던 락과 로그

데이터베이스와 Redis로 나가는 네트워크 I/O를 거의 다 덜어내고 부하를 초당 5,000~8,000건 구간으로 밀어 올리자 흥미로운 풍경이 펼쳐졌다. 평소에는 수십 밀리초짜리 DB 쿼리 뒤에 가려져 존재감조차 없던 **프레임워크 필터, UUID 생성, 콘솔 로그 출력**이 CPU 프로파일의 맨 꼭대기로 치고 올라온 것이다.

> 병목은 사라지지 않고 이동할 뿐이다. 느린 I/O가 가리고 있던 작은 락과 동기 출력은 처리량이 올라가는 순간 다음 벽이 된다.

가장 먼저 눈에 띈 것은 Spring Security 필터 체인의 세부 관측 메트릭이었다. 비즈니스 로직이 마이크로초 단위로 줄어들자 요청마다 필터 체인의 각 단계를 쪼개 기록하던 메트릭 수집 비용이 배보다 큰 배꼽이 되어 있었다. 전체 HTTP 요청 메트릭과 핵심 인증·인가 지표만 남기고 필터 체인 세부 관측을 끄는 설정 한 줄만으로 초당 5,000건 구간의 p95 지연이 **273ms에서 97ms(-65%)**로 내려앉았다.

부하를 초당 8,000건 이상으로 올리자 이번에는 요청마다 로그 추적용 ID를 발급하던 `RequestMdcFilter`에서 스레드들이 줄을 서기 시작했다. 무심코 써 왔던 `UUID.randomUUID()`가 범인이었다. `randomUUID()`는 암호학적 안전성을 위해 내부적으로 `SecureRandom`의 동기화 락을 거는데, 수천 개의 요청 스레드가 매초 이 좁은 문으로 몰리면서 CPU를 잠금 대기에 허비하고 있었다.

```java
private static String resolveRequestId(final HttpServletRequest request) {
    final String header = request.getHeader(REQUEST_ID_HEADER);
    if (isValidRequestId(header)) {
        return header;
    }
    final ThreadLocalRandom random = ThreadLocalRandom.current();
    return HEX_FORMAT.toHexDigits(random.nextLong()) + HEX_FORMAT.toHexDigits(random.nextLong());
}
```

로그 추적용 식별자에는 암호학적 난수가 필요하지 않다. 스레드마다 독립된 시드를 쓰는 `ThreadLocalRandom`으로 `long` 두 개를 뽑아 128비트 16진수 문자열로 이어 붙이도록 바꾸자 락 경합이 흔적도 없이 사라졌다. (외부에서 넘어오는 `X-Request-Id` 헤더에는 길이 64자와 허용 문자 검증을 덧대 로그 인젝션 통로도 함께 막았다.)

여기에 더해 초당 만 건에 육박하는 정상 `200 OK` 요청마다 동기식 `ConsoleAppender`로 `INFO` 로그를 찍느라 표준 출력 락 앞에서 스레드가 밀리던 문제도 함께 정리했다. 운영 추적에 꼭 필요한 오류(`status >= 400`)와 느린 요청(`>= 500ms`)만 `INFO`로 남기고 빠른 정상 조회는 `DEBUG`로 내린 뒤 `AsyncAppender`(큐 크기 8,192)로 전환하자, 초당 8,000건에서 p95가 **92ms에서 25ms(-73%)**로 떨어졌다. 마지막으로 Java 25의 객체 헤더 압축 옵션(`-XX:+UseCompactObjectHeaders`)까지 적용해 ABBA 교차 측정으로 평균 CPU 사용량이 20% 줄어드는 것을 확인한 뒤 최종 부하를 걸었다.

![k6 15,000 req/s 100초 연속 부하 테스트 결과](./k6-100s-result.png)

출발선에서 482 TPS에 3만 9천 건의 에러를 뿜던 서버는 똑같은 3 vCPU 위에서 **20초 피크 14,826 TPS(평균 5ms, p95 21ms, 실패 0건)**, **100초 연속 부하 12,134 TPS(총 121만 건 처리)**를 버텨 내는 상태가 되었다.

모든 최적화가 끝난 것처럼 보였다. 새 버전을 롤링 배포한 직후의 **첫 10초**를 들여다보기 전까지는 말이다.

## 배포 직후 첫 10초는 왜 느릴까

평소 안정 구간에서는 p95 9.3ms로 날아다니던 컨테이너가, 막 기동을 마치고 트래픽을 받기 시작한 **처음 10초 동안에는 p95 2,556ms**(첫 1초는 `3,072ms`)까지 치솟으며 요청의 19.5%(160건 누락)를 흘리고 있었다.[^2] JVM의 지연 클래스 로딩과 아직 JIT 컴파일을 거치지 않은 인터프리터 실행, 그리고 프레임워크의 첫 요청 초기화 비용이 배포 직후 들어온 실제 사용자의 요청 스레드 위에서 한꺼번에 터지고 있었던 것이다.

처음 세운 가설은 애플리케이션을 미리 한 번 실행해 클래스 로딩과 메서드 실행 기록을 파일로 구워 두는 Java 25의 **AOT Cache(Ahead-Of-Time Cache, JEP 483/515)**였다. 구워 둔 캐시 파일을 읽고 올라오면 기동 직후의 콜드 스타트 지연도 자연히 사라지지 않을까 기대했다. 개발 서버 로그 5만여 건의 실제 호출 비율을 본떠 조회 API 14종을 학습시킨 뒤, 캐시 유무만 바꿔 가며 10쌍 교차 측정을 돌려 보았다.

![AOT Cache 단독 비교 Grafana 대시보드 (10쌍 중앙값)](./grafana-aot-only.png)

결과는 우리의 기대를 정면으로 뒤집었다. 애플리케이션이 뜰 때까지 걸리는 시작 시간(Ready)은 13.5초에서 **8.9초(-34%)**로 10번 모두 확실하게 빨라졌다. 그런데 정작 우리가 고치려 했던 **Ready 직후 0~40초 구간의 p95 응답 시간은 1,669ms에서 2,064ms로 10번 모두 오히려 더 느려졌다.** 시작이 빨라진 만큼 덜 데워진 상태로 트래픽을 맞이했고, 2코어로 제한된 컨테이너 안에서 초반 백그라운드 JIT 컴파일과 실제 요청 스레드가 CPU를 두고 다툰 영향으로 보였다. 추측으로 옵션을 밀어붙이는 대신 AOT Cache 단독 도입은 그 자리에서 접었다.

## 문을 열기 전에 스스로 달구기

결국 외부 손님을 맞기 전에 서버 스스로 실제 요청이 지나가는 길을 미리 달궈 놓아야 했다. 간혹 리플렉션으로 컨트롤러나 서비스 메서드만 직접 호출해 예열하는 방식도 쓰이지만, 그렇게 해서는 앞단의 Tomcat 스레드 풀, 서블릿 필터 체인, `DispatcherServlet`, Jackson 직렬화 경로가 전혀 데워지지 않는다.

그래서 모든 빈이 준비된 가장 마지막 순서(`ApplicationRunner`, `Ordered.LOWEST_PRECEDENCE`)에 자기 자신의 로컬 루프백(`127.0.0.1`)으로 **실제 HTTP GET 요청 2,000건(동시성 10, 공개 조회 API 7종)**을 직접 쏘는 `AppWarmupRunner`를 만들었다.

<figure class="bv-figure">
  <div class="bv-header">
    <p class="bv-title">기동 직후 자체 HTTP 웜업과 Readiness 트래픽 게이트</p>
    <p class="bv-subtitle">ApplicationRunner가 끝날 때까지 Readiness가 열리지 않는 Spring Boot 생명주기로 예열 전 트래픽 유입을 차단합니다.</p>
  </div>
  <svg class="bv-svg" viewBox="0 0 760 218" role="img" aria-label="컨테이너 기동 중에는 Readiness 503으로 외부 트래픽을 막고, AppWarmupRunner가 로컬 루프백으로 HTTP 2,000건을 쏘아 서블릿부터 직렬화까지 예열한 뒤에만 Readiness 200 UP으로 트래픽을 개방하는 흐름도">
    <!-- Step 1 -->
    <rect x="16" y="14" width="220" height="134" rx="14" fill="var(--bv-bad-tint)" stroke="var(--bv-bad-border)" />
    <text x="126" y="42" text-anchor="middle" fill="var(--bv-bad-ink)" font-size="12.5" font-weight="700">1. 기동 · 외부 트래픽 차단</text>
    <rect x="30" y="56" width="192" height="76" rx="10" fill="var(--bv-node)" stroke="var(--bv-bad-border)" />
    <text x="126" y="80" text-anchor="middle" fill="var(--bv-ink)" font-size="11.5" font-weight="600">AOT Cache 기동 (13.5s → 8.7s)</text>
    <text x="126" y="100" text-anchor="middle" fill="var(--bv-bad-ink)" font-size="11.5" font-weight="600">/health/readiness → 503</text>
    <text x="126" y="118" text-anchor="middle" fill="var(--bv-muted)" font-size="10.5">로드 밸런서 라우팅 대기</text>

    <line x1="242" y1="81" x2="262" y2="81" stroke="var(--bv-muted)" stroke-width="2" stroke-dasharray="2 5" stroke-linecap="round" />

    <!-- Step 2 -->
    <rect x="268" y="14" width="224" height="134" rx="14" fill="var(--bv-group)" stroke="var(--bv-border)" />
    <text x="380" y="42" text-anchor="middle" fill="var(--bv-ink)" font-size="12.5" font-weight="600">2. AppWarmupRunner 예열</text>
    <rect x="282" y="56" width="196" height="76" rx="10" fill="var(--bv-node)" stroke="var(--bv-border)" />
    <text x="380" y="80" text-anchor="middle" fill="var(--bv-ink)" font-size="11.5" font-weight="600">127.0.0.1 루프백 HTTP 2,000건</text>
    <text x="380" y="100" text-anchor="middle" fill="var(--bv-muted)" font-size="11">공개 조회 API 7종 · 동시성 10</text>
    <text x="380" y="118" text-anchor="middle" fill="var(--bv-muted)" font-size="10.5">Tomcat ~ 필터 ~ Jackson ~ JPA 예열</text>

    <line x1="498" y1="81" x2="518" y2="81" stroke="var(--bv-good)" stroke-width="2" stroke-dasharray="2 5" stroke-linecap="round" />

    <!-- Step 3 -->
    <rect x="524" y="14" width="220" height="134" rx="14" fill="var(--bv-good-tint)" stroke="var(--bv-good-border)" />
    <text x="634" y="42" text-anchor="middle" fill="var(--bv-good-ink)" font-size="12.5" font-weight="700">3. Readiness 개방 · 투입</text>
    <rect x="538" y="56" width="192" height="76" rx="10" fill="var(--bv-node)" stroke="var(--bv-good-border)" />
    <text x="634" y="80" text-anchor="middle" fill="var(--bv-good-ink)" font-size="11.5" font-weight="700">/health/readiness → 200 UP</text>
    <text x="634" y="100" text-anchor="middle" fill="var(--bv-ink)" font-size="11.5" font-weight="600">첫 10초 p95 2,556ms → 33.0ms</text>
    <text x="634" y="118" text-anchor="middle" fill="var(--bv-good-ink)" font-size="10.5">200ms 초과 · 누락 요청 0.0%</text>

    <!-- Bottom Guard -->
    <rect x="16" y="164" width="728" height="42" rx="10" fill="var(--bv-node)" stroke="var(--bv-border)" />
    <text x="380" y="190" text-anchor="middle" fill="var(--bv-muted)" font-size="11.5" font-weight="500">기동 보호 안전장치 · 상대 경로만 허용(SSRF 차단) · 단건 2초 / 전체 15초 타임아웃 · 본문 즉시 폐기 및 기동 실패 격리</text>
  </svg>
</figure>

여기서 Spring Boot의 기본 생명주기가 아주 깔끔한 선물을 주었다. Spring Boot는 등록된 모든 `ApplicationRunner`의 실행이 끝나야 비로소 애플리케이션 상태를 `ReadinessState.ACCEPTING_TRAFFIC`으로 바꾼다. 덕분에 별도의 커스텀 상태 플래그를 하나도 만들지 않았는데도, **자체 웜업이 도는 동안에는 `/actuator/health/readiness`가 자동으로 `503 OUT_OF_SERVICE`를 내려 로드 밸런서의 트래픽 유입을 막아 주고**, 2,000건의 예열이 끝나는 즉시 `200 UP`으로 문을 열어 주었다.

물론 예열 로직이 운영 배포의 시한폭탄이 되지 않도록 안전핀도 겹겹이 꽂았다. 상대 경로(`/`로 시작하고 `//`는 거부)만 허용해 서버가 내부망의 엉뚱한 주소로 요청을 보내는 사고(SSRF)를 막았고, 단건 타임아웃 2초와 전체 웜업 상한 15초를 걸어 예열 대상 API에 문제가 있더라도 서버 기동 자체가 영원히 멈추지 않게 격리했다. 응답 본문도 메모리에 담지 않고 `OutputStream.nullOutputStream()`으로 즉시 비워 예열 도중 불필요한 가비지가 쌓이지 않게 했다.

![앱 웜업 + AOT Cache 비교 Grafana 대시보드 (10회 중앙값)](./grafana-app-warmup-aot.png)

그리고 여기서 앞서 보류해 두었던 **AOT Cache**를 다시 꺼내 자체 HTTP 웜업과 나란히 조합해 보았다. 결과는 절묘했다.

<figure class="bv-figure">
  <div class="bv-header">
    <p class="bv-title">컨테이너 기동부터 응답 완전 안정화까지의 단계별 시간 분할 (10회 중앙값)</p>
    <p class="bv-subtitle">새로 추가된 자체 HTTP 예열 구간을 포함하더라도, AOT Cache가 앞단 기동 시간을 덜어 주어 전체 안정화 시간이 22.6초에서 18.5초로 줄어듭니다.</p>
  </div>
  <svg class="bv-svg" viewBox="0 0 760 248" role="img" aria-label="웜업이 없을 때는 기동 13.5초 뒤 실트래픽 불안정 구간 9.1초가 이어져 총 22.6초가 걸리고 160건이 누락되지만, AOT Cache와 자체 HTTP 웜업을 결합하면 기동과 2,000건 예열을 8.7초 안에 마치고 개방 직후 p95 33.0ms로 총 18.5초에 안정화되는 단계별 시간 분할 차트">
    <!-- Time Axis -->
    <g fill="var(--bv-muted)" font-size="11.5" text-anchor="middle">
      <text x="148" y="20">0초</text>
      <text x="268" y="20">5초</text>
      <text x="388" y="20">10초</text>
      <text x="508" y="20">15초</text>
      <text x="628" y="20">20초</text>
      <text x="712" y="20">23.5초</text>
    </g>
    <g stroke="var(--bv-grid)" stroke-width="1">
      <line x1="148" y1="28" x2="148" y2="226" />
      <line x1="268" y1="28" x2="268" y2="226" />
      <line x1="388" y1="28" x2="388" y2="226" />
      <line x1="508" y1="28" x2="508" y2="226" />
      <line x1="628" y1="28" x2="628" y2="226" />
    </g>

    <!-- Row 1: No Warmup (13.5s + 9.1s = 22.6s) -> 24px per sec -->
    <text x="16" y="64" fill="var(--bv-ink)" font-size="12.5" font-weight="700">웜업 없음</text>
    <text x="16" y="82" fill="var(--bv-muted)" font-size="11.5">총 22.6초</text>
    <rect x="148" y="42" width="324" height="52" rx="6" fill="var(--bv-node)" stroke="var(--bv-border-strong)" />
    <text x="310" y="65" text-anchor="middle" fill="var(--bv-ink)" font-size="12" font-weight="600">일반 앱 기동 (13.5초)</text>
    <text x="310" y="83" text-anchor="middle" fill="var(--bv-muted)" font-size="11">예열 없이 즉시 문 개방</text>
    <rect x="474" y="42" width="216" height="52" rx="6" fill="var(--bv-bad-tint)" stroke="var(--bv-bad-border)" />
    <text x="582" y="65" text-anchor="middle" fill="var(--bv-bad-ink)" font-size="12" font-weight="700">실트래픽 불안정 (9.1초)</text>
    <text x="582" y="83" text-anchor="middle" fill="var(--bv-bad-ink)" font-size="11">첫 10초 p95 2,556ms · 160건 누락</text>

    <!-- Row 2: Self HTTP Warmup Only (13.2s Ready incl warmup + 8.9s post = 22.1s) -->
    <text x="16" y="132" fill="var(--bv-ink)" font-size="12.5" font-weight="600">자체 웜업 단독</text>
    <text x="16" y="150" fill="var(--bv-muted)" font-size="11.5">총 22.1초</text>
    <rect x="148" y="110" width="317" height="52" rx="6" fill="var(--bv-node)" stroke="var(--bv-border-strong)" />
    <text x="306" y="133" text-anchor="middle" fill="var(--bv-ink)" font-size="12" font-weight="600">기동 + 루프백 2,000건 예열 (13.2초)</text>
    <text x="306" y="151" text-anchor="middle" fill="var(--bv-muted)" font-size="11">Readiness 503으로 외부 유입 대기</text>
    <rect x="467" y="110" width="211" height="52" rx="6" fill="var(--bv-good-tint)" stroke="var(--bv-good-border)" />
    <text x="572" y="133" text-anchor="middle" fill="var(--bv-good-ink)" font-size="12" font-weight="600">개방 직후 안정화 (8.9초)</text>
    <text x="572" y="151" text-anchor="middle" fill="var(--bv-good-ink)" font-size="11">첫 10초 p95 26.6ms · 누락 0건</text>

    <!-- Row 3: AOT Cache + Self HTTP Warmup (8.7s Ready + 9.8s post = 18.5s) -->
    <text x="16" y="200" fill="var(--bv-good-ink)" font-size="12.5" font-weight="700">AOT + 자체 웜업</text>
    <text x="16" y="218" fill="var(--bv-good-ink)" font-size="11.5" font-weight="600">총 18.5초 (-18%)</text>
    <rect x="148" y="178" width="209" height="52" rx="6" fill="var(--bv-node)" stroke="var(--bv-good-border)" />
    <text x="252" y="201" text-anchor="middle" fill="var(--bv-ink)" font-size="11.5" font-weight="700">AOT 기동 + 예열 완료 (8.7초)</text>
    <text x="252" y="219" text-anchor="middle" fill="var(--bv-muted)" font-size="10.5">앞단 기동 -4.5초 단축</text>
    <rect x="359" y="178" width="233" height="52" rx="6" fill="var(--bv-good-tint)" stroke="var(--bv-good-border)" />
    <text x="475" y="201" text-anchor="middle" fill="var(--bv-good-ink)" font-size="12" font-weight="700">개방 직후 안정화 (9.8초)</text>
    <text x="475" y="219" text-anchor="middle" fill="var(--bv-good-ink)" font-size="11">첫 10초 p95 33.0ms · 누락 0건</text>
  </svg>
</figure>

트래픽 유입 직후의 첫 10초 지연은 자체 HTTP 웜업이 **2,556ms에서 26.6ms(-99%, 누락 0건)**로 완벽하게 잠재웠다. 그리고 단독으로 썼을 때는 초반 지연을 줄이지 못해 탈락했던 AOT Cache가, 이번에는 **새로 추가된 2,000건 예열 때문에 길어질 뻔한 컨테이너 준비 시간을 앞단에서 4.5초 이상 벌어 주는 보완재**로서 제 몫을 톡톡히 해냈다. 두 기법을 짝지은 덕분에 컨테이너 시작부터 응답이 완전히 안정되기까지의 전체 시간도 22.6초에서 18.5초로 줄어들었다.

다만 자체 HTTP 웜업 역시 적용해서는 안 되는 경계가 분명하다. 주문 생성이나 장바구니 담기처럼 상태를 바꾸는 쓰기(`POST`·`DELETE`) API를 예열 목록에 넣으면 서버가 뜰 때마다 가짜 데이터가 쌓이는 사고가 나므로 반드시 부작용 없는 읽기 전용(`GET`) 경로만 골라야 한다. 또한 요청이 들어오는 순간 초 단위로 즉시 컨테이너를 띄워 응답해야 하는 서버리스 환경에서는 기동마다 수천 건을 예열하는 대기 시간 자체가 오히려 독이 될 수 있다.

## 마치며

돌이켜보면 성능 최적화는 어디선가 들은 '가장 빠른 비법 하나'를 적용해 단번에 끝내는 작업이 아니었다. 초당 200건에서는 누락된 복합 인덱스가, 1,000건에서는 DB 커넥션 풀이, 5,000건에서는 Redis 왕복과 프레임워크 메트릭이, 8,000건에서는 `UUID.randomUUID()`의 숨은 락과 동기 콘솔 로그가, 그리고 마지막 배포 경계에서는 차갑게 식어 있던 JVM이 차례대로 모습을 드러냈다.

트래픽 병목을 마주했을 때 추측으로 여러 튜닝을 한꺼번에 쏟아부으면 무엇이 진짜 약이었고 무엇이 독이었는지 영영 알 수 없게 된다. 마치 AOT Cache 단독 실험에서 기동 시간은 줄었지만 초반 응답 지연은 오히려 나빠졌던 것을 교차 측정 숫자로 확인하고서야 올바른 조합을 찾을 수 있었던 것처럼 말이다.

결국 시스템을 빠르게 만드는 일은 거대한 마법이 아니라, 한 겹의 병목을 걷어낼 때마다 새로 드러나는 다음 병목을 정직하게 측정하고 그 대가(캐시 지연, 준비 시간)를 어디까지 감수할지 결정해 나가는 꾸준한 실험의 연속이다.

[^1]: 상품 상세 처리량 실험은 로컬 단일 머신 위 애플리케이션 컨테이너(3 vCPU 제한)·MySQL·Redis 환경에서 상품 100만 건 중 단건 핫키를 대상으로 측정했다. 따라서 절대 TPS 수치 자체보다 병목이 DB → Redis → CPU 락·로깅으로 이동하는 계층별 개선 추이에 초점을 두어 읽어야 하며, 실제 운영 인스턴스(`x86_64`) 적용 전에는 로드 밸런서의 readiness/liveness 헬스체크 분리 설정과 함께 재측정이 필요하다.
[^2]: 콜드 스타트 및 웜업 교차 측정은 로컬 Docker(`arm64`, 앱 컨테이너 2코어·2GB 제한)에서 Ready 전환 즉시 조회 API 14종에 초당 200건 부하를 100초간 인가하며 10회 반복 측정한 중앙값이다. 참고한 선행 사례로는 [카카오페이의 JVM 웜업 여정](https://tech.kakaopay.com/post/jvm-warm-up/), [우아한형제들의 Warm-up 적용 사례](https://techblog.woowahan.com/9935/), [OpenJDK JEP 483/515](https://openjdk.org/jeps/483)가 있다.
