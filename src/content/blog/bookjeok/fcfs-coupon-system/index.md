---
visible: true
title: "5,000장 쿠폰은 왜 23,450장이나 발급됐을까"
description: "초과 발급을 막는 비관적 락에서 출발해 수만 건의 거절 트래픽 방어와 비동기 발급 정합성까지 단계별로 짚어 간다."
heroImage: "./thumbnail.png"
date: 2026-11-12 14:13:20
tags:
  - 쿠폰
  - 동시성
  - Redis
  - Kafka
  - 캐시
---

선착순 이벤트에서 시스템이 지켜야 할 가장 첫 번째 약속은 빠름이 아니라 정확함이다. 예산에 맞춰 5,000장의 할인 쿠폰을 준비했다면 아무리 많은 사람이 동시에 몰려도 발급된 쿠폰은 정확히 5,000장이어야 한다.

처음 작성되어 있던 쿠폰 발급 코드는 언뜻 보기에 아무 문제가 없어 보였다. 쿠폰 테이블의 `issued_quantity`가 `total_quantity`보다 작은지 확인하고, 숫자를 1 올린 뒤 사용자 쿠폰함(`owned_coupon`)에 행을 하나 넣어 주는 직관적인 흐름이었다.

하지만 로컬에서 동시 부하 테스트를 걸어 본 결과는 충격적이었다. 100장 한정 쿠폰에는 287개의 발급 행이 생겼고, 5,000장 한정 쿠폰에 초당 5,000건 부하를 쏘자 쿠폰 테이블의 `issued_quantity` 카운터는 얌전히 `5,000`에서 멈췄는데 정작 발급 이력 테이블(`owned_coupon`)에는 무려 **23,450장(4.7배)**의 쿠폰이 찍혀 있었다. 카운터까지 거짓말을 하고 있었던 셈이다.

## 거짓말을 하고 있던 재고 카운터

범인은 전형적인 **확인 후 실행(Check-Then-Act)**과 **갱신 손실(Lost Update)**의 결합이었다. 수십 개의 트랜잭션이 동시에 같은 `issued_quantity`(예: 4,999)를 읽어 모두 "아직 한 장 남았네!"라고 통과한 뒤 각자 `owned_coupon`에 행을 추가(`INSERT`)하고, 마지막에 모두 똑같이 `issued_quantity = 5000`으로 덮어쓰면서 앞선 증가분들이 흔적도 없이 증발해 버린 것이다.

성능을 논하기 전에 무너진 정합성의 기준선부터 세워야 했다. 일반 조회 쿼리와 발급 전용 쿼리를 분리해, 발급 경로의 쿠폰 조회(`findByIdForUpdate`)에만 비관적 배타 락(`PESSIMISTIC_WRITE`)을 걸었다. 아울러 운영자가 쿠폰을 등록하는 관리자 API에서도 발급 수량(`issuedQuantity`)을 입력값으로 받지 않고 서버가 항상 `0`으로 초기화하도록 입력 경계를 함께 잠갔다.

```java
@Lock(LockModeType.PESSIMISTIC_WRITE)
@Query("select c from Coupon c where c.id = :couponId and c.deletedAt is null")
Optional<Coupon> findByIdForUpdate(@Param("couponId") Long couponId);
```

<figure class="bv-figure">
  <div class="bv-header">
    <p class="bv-title">선착순 5,000장 동시 부하: 카운터 착시와 초과 발급 실측</p>
    <p class="bv-subtitle">목표 5,000 RPS 동시 요청 시 쿠폰 카운터(issued_quantity)와 실제 보유 쿠폰 행(owned_coupon) 비교</p>
  </div>
  <svg class="bv-svg" viewBox="0 0 760 292" role="img" aria-label="5,000장 한정 쿠폰에 동시 부하를 인가했을 때 락 적용 전에는 카운터만 5,000으로 찍히고 실제 보유 쿠폰 행은 23,450장이 초과 발급되었으나, 비관적 락 적용 후 카운터와 발급 행이 모두 5,000장으로 정확히 일치한 막대 차트">
    <!-- Horizontal grid lines -->
    <g stroke="var(--bv-grid)" stroke-width="1">
      <line x1="78" y1="36" x2="724" y2="36" />
      <line x1="78" y1="74" x2="724" y2="74" />
      <line x1="78" y1="113" x2="724" y2="113" />
      <line x1="78" y1="151" x2="724" y2="151" />
      <line x1="78" y1="228" x2="724" y2="228" />
    </g>
    <!-- 5,000 Limit dashed reference line -->
    <line x1="78" y1="190" x2="724" y2="190" stroke="var(--bv-border-strong)" stroke-width="1.2" stroke-dasharray="4 4" />

    <!-- Y-axis labels -->
    <g fill="var(--bv-muted)" font-size="11.5" text-anchor="end">
      <text x="68" y="40">25,000</text>
      <text x="68" y="78">20,000</text>
      <text x="68" y="117">15,000</text>
      <text x="68" y="155">10,000</text>
      <text x="68" y="194">5,000</text>
      <text x="68" y="232">0</text>
    </g>

    <!-- Bar 1: Limit 5,000 -->
    <rect x="117" y="190" width="102" height="38" rx="5" fill="var(--bv-muted)" opacity="0.35" />
    <text x="168" y="180" text-anchor="middle" fill="var(--bv-ink)" font-size="12.5" font-weight="600">5,000장</text>
    <text x="168" y="252" text-anchor="middle" fill="var(--bv-ink)" font-size="12" font-weight="600">준비된 한도</text>
    <text x="168" y="270" text-anchor="middle" fill="var(--bv-muted)" font-size="11">예산 목표 수량</text>

    <!-- Bar 2: Counter before lock (5,000 illusion) -->
    <rect x="273" y="190" width="102" height="38" rx="5" fill="var(--bv-node)" stroke="var(--bv-border-strong)" />
    <text x="324" y="180" text-anchor="middle" fill="var(--bv-muted)" font-size="12.5" font-weight="600">5,000 (착시)</text>
    <text x="324" y="252" text-anchor="middle" fill="var(--bv-ink)" font-size="12" font-weight="600">락 적용 전 카운터</text>
    <text x="324" y="270" text-anchor="middle" fill="var(--bv-muted)" font-size="11">issued_quantity (갱신 손실)</text>

    <!-- Bar 3: Actual rows before lock (23,450 over-issued) -->
    <rect x="429" y="48" width="102" height="180" rx="6" fill="var(--bv-bad)" />
    <text x="480" y="36" text-anchor="middle" fill="var(--bv-bad-ink)" font-size="13.5" font-weight="700">23,450장 (4.7×)</text>
    <text x="480" y="252" text-anchor="middle" fill="var(--bv-bad-ink)" font-size="12" font-weight="700">락 적용 전 실제 행</text>
    <text x="480" y="270" text-anchor="middle" fill="var(--bv-bad-ink)" font-size="11">owned_coupon (+18,450 초과)</text>

    <!-- Bar 4: After pessimistic lock (5,000 exact) -->
    <rect x="585" y="190" width="102" height="38" rx="5" fill="var(--bv-good)" />
    <text x="636" y="180" text-anchor="middle" fill="var(--bv-good-ink)" font-size="12.5" font-weight="700">5,000장 (일치)</text>
    <text x="636" y="252" text-anchor="middle" fill="var(--bv-good-ink)" font-size="12" font-weight="700">비관적 락 적용 후</text>
    <text x="636" y="270" text-anchor="middle" fill="var(--bv-good-ink)" font-size="11">카운터 · 발급 행 오차 0</text>
  </svg>
  <div class="bv-banner bv-banner--good">정합성 기준선 확보(5,000 : 5,000 일치) 후, 894.7 RPS에 묶인 처리량을 앞단 캐시·게이트와 비동기 큐로 단계별 확장</div>
</figure>

다시 똑같은 목표 5,000 RPS 부하를 걸자 `issued_quantity`와 `owned_coupon` 행 수는 **5,000 대 5,000**으로 한 치의 오차도 없이 맞아떨어졌다. 하지만 그 대가는 혹독했다. 모든 발급 트랜잭션이 쿠폰 행 하나에 걸린 잠금 앞에 한 줄로 서면서 실제 처리량은 **894.7 RPS**에 갇혔고, 요청의 83%가 타임아웃과 실패로 떨어져 나갔다.[^1]

비관적 락은 해결의 끝이 아니라 출발선이었다. 이제 이 좁은 문을 두드리는 트래픽의 정체를 하나씩 뜯어볼 차례였다.

## 거절당할 요청이 먼저 DB를 때린다

선착순 쿠폰 트래픽을 자세히 들여다보면 재미있는 비대칭이 보인다. 실제로 쿠폰을 받아 가는 행운의 5,000건보다, **오픈 시각 몇 분 전부터 버튼을 연타하거나 매진된 뒤에 뒤늦게 들어와 거절당하는 요청**이 몇 배나 더 많다는 사실이다. 초당 500건씩 30초 동안 '발급 시작 전' 요청을 보내 보니, 거절당할 것이 뻔한 15,000건 전부가 매번 MySQL을 찔러 똑같은 쿠폰 정책(시작 시각·종료 시각)을 읽고 있었다.

여러 캐시 기법을 한꺼번에 섞으면 무엇이 실제 효과를 냈는지 알 수 없으므로, 똑같은 부하 조건(초당 500회 × 30초) 위에서 한 단계씩 계단을 밟아 올라가며 숫자를 비교했다.

첫 계단은 캐시를 먼저 확인하고 비어 있을 때만 DB를 읽어 채워 두는 **Redis Cache-Aside**였다. 정책 조회를 쓰기 트랜잭션 바깥으로 빼내 Redis에 캐싱하자 15,000번 나가던 DB 조회가 1,278번(-91.5%)으로 줄었다. 하지만 1초 TTL이 만료되는 순간마다 수십 개의 요청이 동시에 빈 캐시를 발견하고 한꺼번에 MySQL로 몰려가는 **캐시 스탬피드(Cache Stampede)** 현상이 남았다. 30초 동안 1초짜리 캐시는 서른 번만 만료되는데 DB 조회는 1,278번이나 나갔다는 것이 그 증거였다.

두 번째 계단으로 캐시가 비었을 때 단 한 명만 DB를 읽고 나머지는 잠시 기다렸다 결과를 받아 가는 **Single-Flight**를 얹었다. 서버가 여러 대일 때를 대비해 JVM 로컬 락 대신 Redis 분산 락을 썼고, 캐시 조회와 락 선점 사이의 틈을 없애기 위해 Lua 스크립트 한 번으로 `HIT`·`LOAD`·`WAIT`를 원자적으로 갈랐다.

효과는 극적이었다. 1,278번이던 정책 DB 조회가 이론상 최솟값에 가까운 **28번(-97.8%)**으로 줄어들었다. 그런데 예상치 못한 부작용이 함께 찍혔다. 대표로 총대를 메고 DB를 읽으러 간 요청 하나가 지연(실험 조건 100ms)되면 뒤에서 기다리던 수십 개의 요청이 덩달아 발이 묶이면서, **꼬리 지연인 p99 응답 시간이 103.31ms에서 119.64ms로 오히려 나빠진 것**이다.

이 대기 시간을 없애기 위해 세 번째 계단인 **SWR(Stale-While-Revalidate)**로 올라섰다. 쿠폰의 시작·종료 시각 같은 정책 데이터는 만료 직후 수백 밀리초 동안 직전 값을 보여 준다고 해서 큰일이 나지 않는다(최종 수량 방어선은 여전히 뒷단에 있기 때문이다). Redis Hash에 정책 값과 조회 시각을 함께 넣어 두고, 유효 시간이 살짝 지난 직후에는 **기다리게 하는 대신 직전 값을 즉시 돌려주면서 딱 한 개의 요청에게만 백그라운드 갱신권을 넘기도록** Lua 스크립트를 고쳤다.

```lua
local now = tonumber(ARGV[1])
local fetchedAt = tonumber(fetchedAtStr)
if now - fetchedAt < tonumber(ARGV[2]) then
    return {'HIT', value, stockState}
end

local acquired = redis.call('SET', KEYS[2], ARGV[3], 'NX', 'PX', ARGV[4])
if acquired then return {'STALE_REFRESH', value, stockState} end
return {'HIT', value, stockState}
```

| 측정 지표 (초당 500회 · 30초) | 캐시 없음 | Cache-Aside | Single-Flight | SWR |
| --- | ---: | ---: | ---: | ---: |
| **정책 DB 조회 횟수** | 15,000회 | 1,278회 | **28회** | 50회 |
| **캐시 적중률** | 0% | 91.48% | 99.81% | **99.99%** |
| **응답 시간 p99** | 53.34ms | 103.31ms | 119.64ms | **6.12ms** |

대기가 사라지자 119.64ms까지 치솟았던 p99 응답 시간은 **6.12ms**로 곤두박질쳤다. 다만 여기서 솔직하게 짚고 넘어가야 할 숫자가 있다. 캐시 적중률은 99.99%로 가장 높았지만, 만료 주기가 다가올 때마다 미리 백그라운드 갱신을 돌린 탓에 **실제 DB 조회 횟수는 28회에서 50회로 오히려 스물두 번 늘어났다.** 만약 캐시 적중률 그래프 하나만 쳐다봤다면 놓쳤을 트레이드오프다. 약간의 백그라운드 DB 조회를 더 지불하고 사용자 꼬리 지연을 살릴 것인지가 Single-Flight와 SWR을 가르는 진짜 기준이었다.

## 답이 정해진 요청은 입구에서 끊기

정책 캐시를 6ms대로 줄여 놓았지만 한 걸음 더 들어가 보니 근본적인 의문이 생겼다. **이미 5,000장이 전부 동난 뒤에도, 혹은 애초에 존재하지도 않는 쿠폰 번호로 찌르는 요청에도 굳이 정책 캐시를 읽어야 할까?**

먼저 매진 이후의 폭주를 막기 위해 마지막 재고를 깎는 Lua 스크립트가 그 자리에서 `coupon:{id}:sold_out` 플래그를 함께 세우도록 했고, 각 애플리케이션 서버의 Caffeine 로컬 캐시가 이 매진 신호를 **1초간** 기억하게 만들었다. 발급 요청이 들어오면 정책 캐시조차 거치지 않고 입구에서 곧바로 매진(`400`)을 돌려보낸다.

매진된 쿠폰에 15,000건을 쏘아 보니 정책 DB 조회는 60회에서 2회로, p99 지연은 98.66ms에서 29.98ms(로컬 캐시 적중 구간 p99 5.35ms)로 줄어들었다. (다만 매진 검사를 맨 앞단으로 끌어올리면 '이미 발급받은 사용자'나 '기한 만료'보다 '매진' 에러 코드가 먼저 나가게 되므로, 이 오류 우선순위는 프론트엔드와 명시적인 제품 규칙으로 합의해 두어야 한다.)

다음은 악의적이거나 잘못된 번호로 없는 쿠폰 ID를 찌르는 **캐시 침투(Cache Penetration)** 방어였다. 없는 ID는 캐시에 영원히 채워지지 않으니 매번 DB까지 무방비로 뚫린다. 이를 두 겹으로 나눴다. 똑같은 없는 ID를 여러 명이 동시에 두드릴 때는 DB 조회가 정상적으로 '결과 없음'을 확인한 경우에 한해 **2초짜리 짧은 Negative Cache**를 남겨 동시 20명 요청의 DB 조회를 단 1회로 묶었다(DB 타임아웃이나 장애는 절대 캐시하지 않아 복구 후 정상 쿠폰이 막히는 오탐을 피했다). 반대로 공격자가 ID를 1씩 바꿔 가며 100개를 스캔할 때는 Negative Cache가 소용없으므로, 사용자별 Redis 카운터로 **10초당 10건**을 넘기면 즉시 `429 Too Many Requests`로 입구를 닫았다.

<figure class="bv-figure">
  <div class="bv-header">
    <p class="bv-title">선착순 쿠폰 앞단 거절 방어선 (매진 로컬 게이트 · 침투 차단 · SWR)</p>
    <p class="bv-subtitle">거절될 요청을 MySQL에 닿기 전 단계별로 걸러 내 실제 발급 쓰기 경로를 보호합니다.</p>
  </div>
  <svg class="bv-svg" viewBox="0 0 760 256" role="img" aria-label="쿠폰 발급 요청이 유입되면 1번 로컬 메모리 매진 게이트, 2번 사용자별 10초 10건 스캔 차단, 3번 2초 부재 캐시와 SWR 정책 캐시를 거쳐 유효한 요청만 Redis Lua 원자 차감으로 진입하는 방어 파이프라인">
    <!-- Gate 1: Sold-out (Badge 1) -->
    <rect x="16" y="18" width="168" height="154" rx="12" fill="var(--bv-group)" stroke="var(--bv-border)" />
    <circle cx="28" cy="18" r="11" fill="var(--bv-good)" />
    <text x="28" y="22" text-anchor="middle" fill="#ffffff" font-size="11" font-weight="700">1</text>
    <text x="104" y="44" text-anchor="middle" fill="var(--bv-ink)" font-size="12.5" font-weight="600">매진 로컬 게이트</text>
    <rect x="28" y="58" width="144" height="100" rx="9" fill="var(--bv-node)" stroke="var(--bv-border)" />
    <text x="100" y="84" text-anchor="middle" fill="var(--bv-ink)" font-size="11.5" font-weight="600">로컬 메모리 1초 기억</text>
    <text x="100" y="106" text-anchor="middle" fill="var(--bv-muted)" font-size="11">다 팔렸으면 즉시 400 반환</text>
    <text x="100" y="127" text-anchor="middle" fill="var(--bv-muted)" font-size="11">정책 DB 조회 60 → 2회</text>
    <text x="100" y="146" text-anchor="middle" fill="var(--bv-muted)" font-size="10.5">적중 구간 p99 5.35ms</text>

    <line x1="188" y1="95" x2="200" y2="95" stroke="var(--bv-muted)" stroke-width="2" stroke-dasharray="2 4" stroke-linecap="round" />

    <!-- Gate 2: Scan Rate Limit (Badge 2) -->
    <rect x="204" y="18" width="168" height="154" rx="12" fill="var(--bv-bad-tint)" stroke="var(--bv-bad-border)" />
    <circle cx="216" cy="18" r="11" fill="var(--bv-bad)" />
    <text x="216" y="22" text-anchor="middle" fill="#ffffff" font-size="11" font-weight="700">2</text>
    <text x="292" y="44" text-anchor="middle" fill="var(--bv-bad-ink)" font-size="12.5" font-weight="700">무작위 스캔 차단</text>
    <rect x="216" y="58" width="144" height="100" rx="9" fill="var(--bv-node)" stroke="var(--bv-bad-border)" />
    <text x="288" y="84" text-anchor="middle" fill="var(--bv-bad-ink)" font-size="11.5" font-weight="600">10초에 10번 넘으면 차단</text>
    <text x="288" y="106" text-anchor="middle" fill="var(--bv-muted)" font-size="11">번호를 바꿔 가며 찔러도</text>
    <text x="288" y="127" text-anchor="middle" fill="var(--bv-bad-ink)" font-size="11">입구에서 429로 돌려보냄</text>
    <text x="288" y="146" text-anchor="middle" fill="var(--bv-muted)" font-size="10.5">100개 스캔 중 90건 차단</text>

    <line x1="376" y1="95" x2="388" y2="95" stroke="var(--bv-muted)" stroke-width="2" stroke-dasharray="2 4" stroke-linecap="round" />

    <!-- Gate 3: Negative + SWR -->
    <rect x="392" y="18" width="168" height="154" rx="12" fill="var(--bv-group)" stroke="var(--bv-border)" />
    <text x="476" y="44" text-anchor="middle" fill="var(--bv-ink)" font-size="12.5" font-weight="600">부재 · SWR 캐시</text>
    <rect x="404" y="58" width="144" height="100" rx="9" fill="var(--bv-node)" stroke="var(--bv-border)" />
    <text x="476" y="84" text-anchor="middle" fill="var(--bv-ink)" font-size="11.5" font-weight="600">없는 번호 2초 기억</text>
    <text x="476" y="106" text-anchor="middle" fill="var(--bv-muted)" font-size="11">정상 미존재 확인 시에만</text>
    <text x="476" y="127" text-anchor="middle" fill="var(--bv-muted)" font-size="11">옛 값 먼저 주고 뒤에서 갱신</text>
    <text x="476" y="146" text-anchor="middle" fill="var(--bv-muted)" font-size="10.5">꼬리 지연 p99 6.12ms</text>

    <line x1="564" y1="95" x2="576" y2="95" stroke="var(--bv-good)" stroke-width="2" stroke-dasharray="2 4" stroke-linecap="round" />

    <!-- Gate 4: Valid Issuance (Badge 3) -->
    <rect x="580" y="18" width="164" height="154" rx="12" fill="var(--bv-good-tint)" stroke="var(--bv-good-border)" />
    <circle cx="592" cy="18" r="11" fill="var(--bv-good)" />
    <text x="592" y="22" text-anchor="middle" fill="#ffffff" font-size="11" font-weight="700">3</text>
    <text x="666" y="44" text-anchor="middle" fill="var(--bv-good-ink)" font-size="12.5" font-weight="700">유효 요청 접수</text>
    <rect x="592" y="58" width="140" height="100" rx="9" fill="var(--bv-node)" stroke="var(--bv-good-border)" />
    <text x="662" y="84" text-anchor="middle" fill="var(--bv-good-ink)" font-size="11.5" font-weight="600">Redis Lua 원자 차감</text>
    <text x="662" y="106" text-anchor="middle" fill="var(--bv-muted)" font-size="11">중복 확인 + 재고 깎기</text>
    <text x="662" y="127" text-anchor="middle" fill="var(--bv-muted)" font-size="11">실패 시 직접 원상 복구</text>
    <text x="662" y="146" text-anchor="middle" fill="var(--bv-good-ink)" font-size="10.5">202 접수 완료 즉시 반환</text>

    <!-- Bottom Guard Note -->
    <rect x="16" y="190" width="728" height="48" rx="10" fill="var(--bv-bad-tint)" stroke="var(--bv-bad-border)" />
    <text x="380" y="219" text-anchor="middle" fill="var(--bv-bad-ink)" font-size="12" font-weight="600">Blocked · 오픈 전 연타·매진 후 폭주·없는 ID 침투 요청을 모두 앞단에서 차단해 MySQL 커넥션과 행 락 보호</text>
  </svg>
</figure>

요청이 들어오면 가장 먼저 로컬 메모리의 매진 신호부터 확인해 이미 동난 쿠폰은 Redis조차 거치지 않고 돌려보낸다(①). 그다음 연속으로 없는 번호를 찌르는 스캔 트래픽을 입구에서 잘라 내고(②), 모든 관문을 통과해 실제로 쿠폰을 받아 갈 자격이 있는 요청만 마지막 Redis 원자 차감 단계로 들여보낸다(③).

## 워커를 늘렸는데 왜 더 느려졌을까

앞단의 거절 트래픽을 모두 쳐냈다면 이제 진짜 쿠폰을 받아 갈 5,000명의 쓰기 병목을 풀 차례다. 사용자 요청 스레드가 MySQL의 행 락과 커밋이 끝날 때까지 붙잡혀 있는 한 피크 트래픽에서는 응답 시간이 늘어질 수밖에 없다. 그래서 발급 흐름을 **접수(`202 Accepted`)**와 **영속화(비동기 워커 → MySQL)** 두 단계로 끊어 냈다.

접수 단계에서는 단일 Lua 스크립트가 중복 발급 여부 확인(`SISMEMBER`), 재고 차감(`DECR`), 예약자 등록(`SADD`), 매진 표시(`SET NX`), 큐 적재를 한 호흡에 처리한다. 여기서 주의할 점은 **Redis Lua 스크립트는 관계형 DB 트랜잭션처럼 중간에 실패했다고 앞선 쓰기를 알아서 롤백해 주지 않는다**는 사실이다. 따라서 스크립트 뒤쪽 단계가 실패하면 앞서 깎았던 재고와 예약 집합을 `INCR`·`SREM`으로 직접 되돌리는 수동 보상 로직을 반드시 짝지어 넣어야 정합성이 깨지지 않는다.

먼저 Redis Streams 기반으로 비동기 파이프라인을 꾸려 초당 5,000건 부하를 다시 걸어 보았다. 동기 발급에서 9.50초까지 밀리던 전체 응답 p99가 **2.66초(-72%)**로 줄어들었고, 발급된 쿠폰 수도 5,000장으로 정확히 일치했다. 그런데 큐에 쌓인 예약 건들을 더 빨리 비워 보려고 백그라운드 워커 수를 1개에서 2개, 다시 4개로 늘려 실험하던 중 아주 흥미로운 역설과 마주쳤다.

워커가 1개일 때 23.22초 걸리던 큐 해소 시간은 워커를 2개로 늘리자 8.95초로 시원하게 줄었다. 그 기세로 **워커를 4개로 늘렸더니, 갑자기 API p99가 40.71ms에서 1,306.55ms로 30배 넘게 폭등**해 버렸다. MySQL 내부 지표를 열어 보니 원인이 선명하게 찍혀 있었다. 네 개의 워커가 동시에 **단 하나의 쿠폰 행(`coupon.id = 1`)의 `issued_quantity`를 올리려고 달려들면서 InnoDB 행 락 대기가 7,089회(누적 대기 30,088ms)**나 폭발한 것이다. 대조군으로 똑같은 워커 4개에게 서로 다른 쿠폰 4종을 나눠 처리하게 하자 행 락 대기 시간은 즉시 91%(2,734ms)나 사라졌다.

<figure class="bv-figure">
  <div class="bv-header">
    <p class="bv-title">단일 쿠폰 행(coupon.id = 1) 앞에서의 워커 4개 잠금 대기 타임라인</p>
    <p class="bv-subtitle">한 줄이 워커 하나입니다. 같은 행을 동시에 갱신하면 한 워커가 쓰는 동안 나머지 세 워커는 모두 빨간 대기 칸에 갇힙니다.</p>
  </div>
  <svg class="bv-svg" viewBox="0 0 760 228" role="img" aria-label="4개의 비동기 워커가 같은 쿠폰 행 하나를 갱신할 때 한 번에 한 워커만 실행되고 나머지 세 워커는 줄지어 행 락을 기다리면서 7,089회의 잠금 대기와 p99 1,306ms 지연이 발생하는 타임라인 히트맵">
    <!-- Top Bracket Annotation -->
    <text x="412" y="20" text-anchor="middle" fill="var(--bv-bad-ink)" font-size="12" font-weight="600">한 워커가 커밋할 때까지 나머지 3개 워커는 같은 행 락 앞에서 줄지어 대기</text>
    <line x1="156" y1="28" x2="668" y2="28" stroke="var(--bv-bad)" stroke-width="1.5" />
    <line x1="156" y1="28" x2="156" y2="35" stroke="var(--bv-bad)" stroke-width="1.5" />
    <line x1="668" y1="28" x2="668" y2="35" stroke="var(--bv-bad)" stroke-width="1.5" />

    <!-- Worker 1 -->
    <text x="74" y="58" text-anchor="end" fill="var(--bv-ink)" font-size="12" font-weight="600">워커 1</text>
    <rect x="90" y="43" width="62" height="20" rx="4" fill="var(--bv-good)" />
    <rect x="156" y="43" width="194" height="20" rx="4" fill="var(--bv-bad)" opacity="0.82" />
    <rect x="354" y="43" width="62" height="20" rx="4" fill="var(--bv-good)" />
    <rect x="420" y="43" width="194" height="20" rx="4" fill="var(--bv-bad)" opacity="0.82" />
    <rect x="618" y="43" width="62" height="20" rx="4" fill="var(--bv-good)" />
    <rect x="684" y="43" width="52" height="20" rx="4" fill="var(--bv-bad)" opacity="0.82" />

    <!-- Worker 2 -->
    <text x="74" y="90" text-anchor="end" fill="var(--bv-ink)" font-size="12" font-weight="600">워커 2</text>
    <rect x="90" y="75" width="62" height="20" rx="4" fill="var(--bv-bad)" opacity="0.82" />
    <rect x="156" y="75" width="62" height="20" rx="4" fill="var(--bv-good)" />
    <rect x="222" y="75" width="194" height="20" rx="4" fill="var(--bv-bad)" opacity="0.82" />
    <rect x="420" y="75" width="62" height="20" rx="4" fill="var(--bv-good)" />
    <rect x="486" y="75" width="194" height="20" rx="4" fill="var(--bv-bad)" opacity="0.82" />
    <rect x="684" y="75" width="52" height="20" rx="4" fill="var(--bv-good)" />

    <!-- Worker 3 -->
    <text x="74" y="122" text-anchor="end" fill="var(--bv-ink)" font-size="12" font-weight="600">워커 3</text>
    <rect x="90" y="107" width="128" height="20" rx="4" fill="var(--bv-bad)" opacity="0.82" />
    <rect x="222" y="107" width="62" height="20" rx="4" fill="var(--bv-good)" />
    <rect x="288" y="107" width="194" height="20" rx="4" fill="var(--bv-bad)" opacity="0.82" />
    <rect x="486" y="107" width="62" height="20" rx="4" fill="var(--bv-good)" />
    <rect x="552" y="107" width="184" height="20" rx="4" fill="var(--bv-bad)" opacity="0.82" />

    <!-- Worker 4 -->
    <text x="74" y="154" text-anchor="end" fill="var(--bv-ink)" font-size="12" font-weight="600">워커 4</text>
    <rect x="90" y="139" width="194" height="20" rx="4" fill="var(--bv-bad)" opacity="0.82" />
    <rect x="288" y="139" width="62" height="20" rx="4" fill="var(--bv-good)" />
    <rect x="354" y="139" width="194" height="20" rx="4" fill="var(--bv-bad)" opacity="0.82" />
    <rect x="552" y="139" width="62" height="20" rx="4" fill="var(--bv-good)" />
    <rect x="618" y="139" width="118" height="20" rx="4" fill="var(--bv-bad)" opacity="0.82" />

    <!-- Legend & Summary Metric -->
    <rect x="90" y="186" width="16" height="14" rx="3" fill="var(--bv-good)" />
    <text x="112" y="198" fill="var(--bv-muted)" font-size="12">실제 DB 쓰기 (한 번에 1개만 통과)</text>
    <rect x="304" y="186" width="16" height="14" rx="3" fill="var(--bv-bad)" opacity="0.82" />
    <text x="326" y="198" fill="var(--bv-bad-ink)" font-size="12" font-weight="600">행 락 대기 (7,089회 · 누적 30.1초)</text>
    <text x="736" y="199" text-anchor="end" fill="var(--bv-bad-ink)" font-size="13.5" font-weight="700">API p99 40.7ms → 1,306ms</text>
  </svg>
</figure>

> 비동기 파이프라인의 처리량은 큐가 아니라, 큐 뒤에서 데이터베이스에 쓰는 모양이 결정한다.

무작정 컨슈머 스레드를 늘리는 것이 능사가 아니라는 사실을 숫자로 확인한 뒤, 메시지 유실 복구와 운영 도구를 체계화하기 위해 전송 계층을 **Kafka**로 옮겼다. 컨슈머(`CouponIssueKafkaConsumer`)는 MySQL 저장 트랜잭션이 완전히 커밋된 뒤에만 레코드 단위로 오프셋을 확정(`ackMode = "RECORD"`)하고, 재전달된 메시지는 유니크 제약과 발급 이력으로 멱등하게 걸러 낸다. 재시도를 모두 소진하고도 실패한 메시지는 증발시키지 않고 실패 메시지 격리 보관소인 데드 레터 토픽(`DLT`, Dead Letter Topic)과 `issuance_dlt_log` 테이블에 원문과 예외 원인을 박제해 두어, 장애 원인을 고친 뒤 운영자가 관리자 API로 최대 100건씩 안전하게 선별 재발행할 수 있는 퇴로를 마련했다.

## 어긋난 재고를 덮어쓰지 않는 이유

재고 차감은 Redis에서 먼저 일어나고 최종 발급 이력은 MySQL에 뒤따라 적히는 구조에서는 두 저장소가 하나의 트랜잭션으로 묶이지 않는다. 만약 마지막 5,000번째 쿠폰을 Redis에서 깎아 재고가 `0`이 되고 `sold_out` 딱지까지 붙었는데, 뒤이은 MySQL 저장이 끝내 실패해 DLT로 빠졌다면 어떻게 될까? DB에는 분명 4,999장만 발급되어 한 장이 남아 있는데, 앞단 Redis가 모든 손님을 매진이라며 돌려보내는 '유령 매진' 상태에 빠진다.

이때 흔히 유혹을 느끼는 해법은 배치를 돌려 두 숫자가 다를 때마다 DB 기준으로 Redis 재고를 자동 덮어쓰기하는 것이다. 하지만 비동기 파이프라인에서 **섣부른 자동 복구는 곧 과발급 사고**로 직결된다. 아직 큐(Kafka) 안에서 날아가고 있는 정상 예약 메시지가 50건 있다면, 그 순간에는 Redis 잔량과 DB 발급 수량이 50만큼 차이나는 것이 지극히 정상이기 때문이다. 그 차이를 유실로 착각해 Redis 재고를 50장 다시 채워 넣는 순간 5,050장이 발급된다.

<figure class="bv-figure">
  <div class="bv-header">
    <p class="bv-title">Kafka 비동기 발급 파이프라인과 60초 읽기 전용 대사(Reconciliation)</p>
    <p class="bv-subtitle">접수(Redis)와 영속화(MySQL)를 분리하고, 섣부른 자동 덮어쓰기 대신 판정식으로 처리 지연과 실제 어긋남(DRIFT)을 가려냅니다.</p>
  </div>
  <svg class="bv-svg" viewBox="0 0 760 306" role="img" aria-label="Redis Lua 접수부터 Kafka 발행·소비, MySQL 커밋 후 오프셋 확정 및 실패 시 DLT 격리로 이어지는 비동기 발급 흐름과, 60초마다 MySQL 집계와 Redis 원본 MGET을 대조해 정상 PENDING과 실제 DRIFT를 판별하는 읽기 전용 대사 다이어그램">
    <!-- Top Group: Kafka Async Pipeline -->
    <rect x="18" y="14" width="724" height="128" rx="14" fill="var(--bv-group)" stroke="var(--bv-border)" />
    <text x="36" y="38" fill="var(--bv-muted)" font-size="12" font-weight="600">비동기 발급 및 실패 격리 경로 (단일 쿠폰 행 락 경합 통제 · 재처리 퇴로 확보)</text>

    <rect x="36" y="52" width="156" height="74" rx="10" fill="var(--bv-node)" stroke="var(--bv-border)" />
    <text x="114" y="81" text-anchor="middle" fill="var(--bv-ink)" font-size="12" font-weight="600">1. Redis Lua 접수</text>
    <text x="114" y="101" text-anchor="middle" fill="var(--bv-muted)" font-size="11">원자 차감 · 202 반환</text>

    <line x1="196" y1="89" x2="208" y2="89" stroke="var(--bv-muted)" stroke-width="2" stroke-dasharray="2 4" stroke-linecap="round" />

    <rect x="212" y="52" width="156" height="74" rx="10" fill="var(--bv-node)" stroke="var(--bv-border)" />
    <text x="290" y="81" text-anchor="middle" fill="var(--bv-ink)" font-size="12" font-weight="600">2. Kafka 발행·소비</text>
    <text x="290" y="101" text-anchor="middle" fill="var(--bv-muted)" font-size="11">워커 동시성 · 락 제어</text>

    <line x1="372" y1="89" x2="384" y2="89" stroke="var(--bv-good)" stroke-width="2" stroke-dasharray="2 4" stroke-linecap="round" />

    <rect x="388" y="52" width="164" height="74" rx="10" fill="var(--bv-good-tint)" stroke="var(--bv-good-border)" />
    <text x="470" y="81" text-anchor="middle" fill="var(--bv-good-ink)" font-size="12" font-weight="700">3. MySQL 커밋 후 ACK</text>
    <text x="470" y="101" text-anchor="middle" fill="var(--bv-good-ink)" font-size="11">유니크 제약 멱등 확정</text>

    <line x1="556" y1="89" x2="568" y2="89" stroke="var(--bv-bad)" stroke-width="2" stroke-dasharray="2 4" stroke-linecap="round" />

    <rect x="572" y="52" width="154" height="74" rx="10" fill="var(--bv-bad-tint)" stroke="var(--bv-bad-border)" />
    <text x="649" y="81" text-anchor="middle" fill="var(--bv-bad-ink)" font-size="12" font-weight="600">4. 실패 시 DLT 격리</text>
    <text x="649" y="101" text-anchor="middle" fill="var(--bv-muted)" font-size="11">최대 100건 선별 재발행</text>

    <!-- Bottom Group: 60s Read-Only Reconciliation -->
    <rect x="18" y="158" width="724" height="134" rx="14" fill="var(--bv-group)" stroke="var(--bv-border)" />
    <text x="36" y="182" fill="var(--bv-muted)" font-size="12" font-weight="600">60초 정기 읽기 전용 대사 (비동기 비행 중 메시지를 유실로 오판해 과발급하는 자동 덮어쓰기 방지)</text>

    <rect x="36" y="196" width="206" height="78" rx="10" fill="var(--bv-node)" stroke="var(--bv-border)" />
    <text x="139" y="222" text-anchor="middle" fill="var(--bv-ink)" font-size="12" font-weight="600">MySQL 집계 + Redis MGET</text>
    <text x="139" y="241" text-anchor="middle" fill="var(--bv-muted)" font-size="11">Caffeine 로컬 캐시 우회</text>
    <text x="139" y="258" text-anchor="middle" fill="var(--bv-muted)" font-size="11">원본 잔량 · sold_out 대조</text>

    <line x1="246" y1="235" x2="258" y2="235" stroke="var(--bv-muted)" stroke-width="2" stroke-dasharray="2 4" stroke-linecap="round" />

    <rect x="262" y="196" width="256" height="78" rx="10" fill="var(--bv-node)" stroke="var(--bv-border-strong)" />
    <text x="390" y="222" text-anchor="middle" fill="var(--bv-ink)" font-size="12" font-weight="700">대사 판정 등식</text>
    <text x="390" y="242" text-anchor="middle" fill="var(--bv-ink)" font-size="11.5" font-weight="500">총량 - DB확정 - 처리중 - Redis = 0</text>
    <text x="390" y="260" text-anchor="middle" fill="var(--bv-muted)" font-size="11">정상 큐 대기분과 실제 누락 분리</text>

    <line x1="522" y1="235" x2="534" y2="235" stroke="var(--bv-muted)" stroke-width="2" stroke-dasharray="2 4" stroke-linecap="round" />

    <rect x="538" y="196" width="188" height="35" rx="8" fill="var(--bv-good-tint)" stroke="var(--bv-good-border)" />
    <text x="632" y="218" text-anchor="middle" fill="var(--bv-good-ink)" font-size="11.5" font-weight="600">PENDING · 큐 처리 중 (정상)</text>

    <rect x="538" y="239" width="188" height="35" rx="8" fill="var(--bv-bad-tint)" stroke="var(--bv-bad-border)" />
    <text x="632" y="261" text-anchor="middle" fill="var(--bv-bad-ink)" font-size="11.5" font-weight="600">DRIFT · 누락 · 유령 매진 경보</text>
  </svg>
</figure>

그래서 우리는 값을 함부로 고치는 대신, 두 저장소의 장부를 나란히 펼쳐 숫자가 맞는지 주기적으로 대조하는 **읽기 전용 정기 대사(Reconciliation)**를 60초마다 돌리는 길을 택했다. MySQL에서는 단일 집계 쿼리로 총수량과 실제 발급 행 수를 읽고, Redis에서는 로컬 Caffeine 캐시를 우회해 `MGET`으로 원본 재고와 매진 키를 직접 읽어 온 뒤 다음 등식에 대입한다.

`전체 수량 - DB 확정 발급량 - 아직 처리 중인 예약(pending) - Redis 현재 잔량 = 0`

이 식을 통하면 지금 눈앞의 차이가 단순히 큐에서 처리 중인 정상 지연(`PENDING`)인지, 아니면 정말로 DB 롤백 등으로 어긋남이 발생한 상태(`DRIFT`)인지 칼같이 갈라낼 수 있다. 실제로 통합 테스트에서 마지막 1장의 DB 저장을 강제로 롤백시켜 보니, 겉보기엔 정상 매진과 똑같이 재고 0과 `sold_out` 키가 서 있었지만 대사기는 정확히 **"재고 1장 누락 및 오매진 신호"**를 집어내 경보를 울렸다.[^2]

물론 모든 쿠폰 기능에 이렇게 무거운 비동기 파이프라인이 필요한 것은 아니다. 상품 상세 페이지에서 '할인 쿠폰 받기'를 누른 직후 같은 화면의 결제창에서 그 쿠폰이 즉시 조회·적용되어야 하는 상시 쿠폰이라면, 비동기 큐의 반영 지연(`202 Accepted`)이 오히려 사용자 경험을 해친다. 초당 수천 건이 한 시점에 폭주하는 한정 수량 이벤트가 아니라 평소 초당 수십 건 이하로 발급되는 일반 프로모션에서는, 처음에 세웠던 MySQL 비관적 락 하나만으로도 정합성과 응답 속도를 훨씬 단순하게 지킬 수 있다.

## 마치며

선착순 쿠폰 시스템을 다듬어 온 여정을 되돌아보면, 처음부터 끝까지 '빠른 부품 하나로 갈아끼우는 일'과는 거리가 멀었다. 23,450장 초과 발급 앞에서 비관적 락으로 정합성의 바닥을 먼저 다지고, 거절 트래픽이 DB를 때리는 것을 보며 캐시와 Single-Flight, SWR을 차례로 얹었으며, 워커 4개가 행 락 앞에서 서로 발을 밟는 모습을 보고서야 비동기 큐 뒤의 쓰기 경합에 눈을 돌렸다.

대용량 선착순 시스템을 설계할 때는 멋진 비동기 아키텍처 그림을 먼저 그리기보다 단계마다 스스로에게 물어볼 질문이 있다. 지금 당장 한 장의 오차도 막아 주는 최종 방어선은 어디에 있는가, 성공하는 소수보다 거절당하는 다수의 요청을 어디서 돌려보내고 있는가, 그리고 캐시(Redis)와 원본(DB)을 분리했을 때 두 세계가 어긋난 사실을 어떻게 알아차릴 것인가.

결국 견고한 고성능 시스템이란 트레이드오프가 없는 마법의 구조를 찾는 일이 아니라, 한 계층의 병목을 풀 때마다 새로 생겨나는 빈틈을 측정과 대사(Reconciliation)라는 눈으로 끝까지 통제해 나가는 과정이다.

[^1]: 이 글의 모든 수치는 격리된 단일 로컬 환경(Docker MySQL 8.4.8·Redis 8.0)에서 동일 조건 비교를 위해 측정한 결과다. 특히 Redis Streams에서 Kafka로 전송 계층을 옮긴 이후의 동일 조건 엔드투엔드 지연 재측정과 다중 서버 배포 시의 Redis 주 노드 페일오버 시나리오는 운영 런북의 후속 검증 과제로 분리해 두었다.
[^2]: 설계 과정에서 참고한 업계 사례로는 올리브영 테크블로그의 [쿠폰 발급 Redis 이전기](https://www.oliveyoung.tech/2022-09-28/Oliveyoung-Coupon-Count-Moving-Redis/) 및 [선착순 쿠폰 미발급 0% 여정](https://oliveyoung.tech/2025-12-15/fcfs-coupon/), 카카오페이 기술블로그의 [분산 시스템에서 로컬 캐시 활용하기](https://tech.kakaopay.com/post/local-caching-in-distributed-systems/)가 있다.
