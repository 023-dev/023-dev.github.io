# Blog Visual 템플릿 레퍼런스

`src/styles/blog-visual.css`의 `--bv-*` 변수를 사용하는 재사용 템플릿입니다. `.md` 글에 그대로 붙여 넣고 텍스트·좌표·수치만 교체해 사용합니다.

## 1. 아키텍처·모듈 경계 다이어그램 (Allowed / Blocked)

```html
<figure class="bv-figure">
  <div class="bv-header">
    <p class="bv-title">모듈 의존성 경계</p>
    <p class="bv-subtitle">허용 방향과 차단 규칙을 빌드 단계에서 강제합니다.</p>
  </div>
  <svg class="bv-svg" viewBox="0 0 760 400" role="img" aria-label="feature 모듈과 core 모듈 간의 허용 및 차단 의존성 구조">
    <!-- feature/ group -->
    <rect x="20" y="16" width="720" height="148" rx="14" fill="var(--bv-group)" stroke="var(--bv-border)" />
    <text x="40" y="42" fill="var(--bv-muted)" font-size="13" font-weight="500">feature/ modules</text>

    <!-- Feature A -->
    <rect x="40" y="56" width="230" height="90" rx="12" fill="var(--bv-group)" stroke="var(--bv-border)" />
    <text x="155" y="80" text-anchor="middle" fill="var(--bv-ink)" font-size="14" font-weight="600">Feature A</text>
    <rect x="54" y="94" width="96" height="38" rx="9" fill="var(--bv-node)" stroke="var(--bv-border)" />
    <text x="102" y="118" text-anchor="middle" fill="var(--bv-ink)" font-size="12.5" font-weight="500">Public API</text>
    <rect x="160" y="94" width="96" height="38" rx="9" fill="var(--bv-node)" stroke="var(--bv-border)" />
    <text x="208" y="118" text-anchor="middle" fill="var(--bv-ink)" font-size="12.5" font-weight="500">impl</text>

    <!-- Blocked cross-feature dotted line -->
    <line x1="286" y1="102" x2="332" y2="102" stroke="var(--bv-bad)" stroke-width="2" stroke-dasharray="2 6" stroke-linecap="round" />
    <line x1="428" y1="102" x2="474" y2="102" stroke="var(--bv-bad)" stroke-width="2" stroke-dasharray="2 6" stroke-linecap="round" />
    <text x="380" y="92" text-anchor="middle" fill="var(--bv-bad-ink)" font-size="12" font-weight="600">Blocked:</text>
    <text x="380" y="108" text-anchor="middle" fill="var(--bv-bad-ink)" font-size="12">cross-feature</text>
    <text x="380" y="124" text-anchor="middle" fill="var(--bv-bad-ink)" font-size="12">impl</text>

    <!-- Feature B -->
    <rect x="490" y="56" width="230" height="90" rx="12" fill="var(--bv-group)" stroke="var(--bv-border)" />
    <text x="605" y="80" text-anchor="middle" fill="var(--bv-ink)" font-size="14" font-weight="600">Feature B</text>
    <rect x="504" y="94" width="96" height="38" rx="9" fill="var(--bv-node)" stroke="var(--bv-border)" />
    <text x="552" y="118" text-anchor="middle" fill="var(--bv-ink)" font-size="12.5" font-weight="500">impl</text>
    <rect x="610" y="94" width="96" height="38" rx="9" fill="var(--bv-node)" stroke="var(--bv-border)" />
    <text x="658" y="118" text-anchor="middle" fill="var(--bv-ink)" font-size="12.5" font-weight="500">Public API</text>

    <!-- Allowed vertical arrow (Neutral muted) -->
    <line x1="190" y1="172" x2="190" y2="200" stroke="var(--bv-muted)" stroke-width="2" stroke-dasharray="2 6" stroke-linecap="round" />
    <text x="190" y="218" text-anchor="middle" fill="var(--bv-muted)" font-size="12.5" font-weight="500">Allowed: feature/ → core/</text>
    <line x1="190" y1="228" x2="190" y2="252" stroke="var(--bv-muted)" stroke-width="2" stroke-dasharray="2 6" stroke-linecap="round" />

    <!-- Blocked vertical arrow (Bad red) -->
    <line x1="570" y1="172" x2="570" y2="200" stroke="var(--bv-bad)" stroke-width="2" stroke-dasharray="2 6" stroke-linecap="round" />
    <text x="570" y="218" text-anchor="middle" fill="var(--bv-bad-ink)" font-size="12.5" font-weight="600">Blocked: core/ → feature/</text>
    <line x1="570" y1="228" x2="570" y2="252" stroke="var(--bv-bad)" stroke-width="2" stroke-dasharray="2 6" stroke-linecap="round" />

    <!-- core/ group -->
    <rect x="20" y="264" width="720" height="86" rx="14" fill="var(--bv-group)" stroke="var(--bv-border)" />
    <text x="40" y="290" fill="var(--bv-muted)" font-size="13" font-weight="500">core/ modules</text>
    <rect x="40" y="302" width="330" height="36" rx="9" fill="var(--bv-node)" stroke="var(--bv-border)" />
    <text x="205" y="325" text-anchor="middle" fill="var(--bv-ink)" font-size="13" font-weight="500">Public API</text>
    <rect x="390" y="302" width="330" height="36" rx="9" fill="var(--bv-node)" stroke="var(--bv-border)" />
    <text x="555" y="325" text-anchor="middle" fill="var(--bv-ink)" font-size="13" font-weight="500">Owning impl modules</text>
  </svg>
  <div class="bv-banner bv-banner--bad">Blocked transitively · Gson · Guava · kotlin-reflect</div>
</figure>
```

## 2. Good / Bad (Do / Don't) 비교 카드

```html
<figure class="bv-figure">
  <div class="bv-grid-2">
    <div class="bv-card bv-card--bad">
      <span class="bv-badge bv-badge--bad">Don't</span>
      <p style="margin: 0.75rem 0 0; font-size: 0.9375rem; line-height: 1.6;">
        동시 요청을 애플리케이션 메모리 락으로만 제어해 멀티 인스턴스 환경에서 중복 생성이 발생합니다.
      </p>
    </div>
    <div class="bv-card bv-card--good">
      <span class="bv-badge bv-badge--good">Do</span>
      <p style="margin: 0.75rem 0 0; font-size: 0.9375rem; line-height: 1.6;">
        DB 유니크 제약과 멱등 키를 함께 적용해 인스턴스 수와 무관하게 중복 생성을 차단합니다.
      </p>
    </div>
  </div>
</figure>
```

## 3. 누적/추이 라인·에어리어 차트 (Grok Light/Dark)

```html
<figure class="bv-figure">
  <div class="bv-header">
    <p class="bv-title">Cumulative PRs</p>
    <p class="bv-subtitle">Merged by the Projects over the month.</p>
  </div>
  <svg class="bv-svg" viewBox="0 0 720 320" role="img" aria-label="30일간 누적 PR 6,806건 추이 그래프">
    <defs>
      <linearGradient id="bvAreaGrad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="var(--bv-accent)" stop-opacity="0.24" />
        <stop offset="100%" stop-color="var(--bv-accent)" stop-opacity="0.01" />
      </linearGradient>
    </defs>
    <!-- Horizontal grid lines -->
    <g stroke="var(--bv-grid)" stroke-width="1">
      <line x1="56" y1="30" x2="680" y2="30" />
      <line x1="56" y1="95" x2="680" y2="95" />
      <line x1="56" y1="160" x2="680" y2="160" />
      <line x1="56" y1="225" x2="680" y2="225" />
      <line x1="56" y1="290" x2="680" y2="290" />
    </g>
    <!-- Y labels -->
    <g fill="var(--bv-muted)" font-size="12" text-anchor="end">
      <text x="46" y="34">8k</text>
      <text x="46" y="99">6k</text>
      <text x="46" y="164">4k</text>
      <text x="46" y="229">2k</text>
      <text x="46" y="294">0</text>
    </g>
    <!-- Area + Line -->
    <path d="M56 290 L160 235 L260 198 L380 155 L520 112 L680 68 L680 290 Z" fill="url(#bvAreaGrad)" />
    <path d="M56 290 L160 235 L260 198 L380 155 L520 112 L680 68" fill="none" stroke="var(--bv-accent)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" />
    <!-- Endpoint marker & value -->
    <circle cx="680" cy="68" r="4.5" fill="var(--bv-accent)" />
    <text x="670" y="54" text-anchor="end" fill="var(--bv-ink)" font-size="13" font-weight="600">6,806</text>
    <!-- X labels -->
    <g fill="var(--bv-muted)" font-size="12">
      <text x="56" y="312" text-anchor="start">Day 1</text>
      <text x="260" y="312" text-anchor="middle">Day 10</text>
      <text x="470" y="312" text-anchor="middle">Day 20</text>
      <text x="680" y="312" text-anchor="end">Day 30</text>
    </g>
  </svg>
</figure>
```

## 4. AS-IS / TO-BE 번호 배지(①·②) + 일상어 캡션 + 하단 대형 결과 비교

도식 안의 핵심 전환점에 원형 번호 배지(`1`, `2`)를 찍고, 도식 바로 아래 본문에서 `(①)`, `(②)`로 1:1 매핑해 설명할 때 사용합니다.

```html
<figure class="bv-figure">
  <div class="bv-header">
    <p class="bv-title">AS-IS와 TO-BE 구조 비교</p>
    <p class="bv-subtitle">좁은 병목 문을 반복 통과하던 구조를 우회해 대기 시간을 걷어냅니다.</p>
  </div>
  <svg class="bv-svg" viewBox="0 0 760 320" role="img" aria-label="AS-IS의 병목 대기 구조와 TO-BE의 분리 처리 구조 및 전후 소요 시간 비교">
    <!-- AS-IS Card -->
    <rect x="16" y="12" width="352" height="296" rx="14" fill="var(--bv-group)" stroke="var(--bv-border)" />
    <rect x="32" y="28" width="60" height="22" rx="6" fill="var(--bv-bad-tint)" stroke="var(--bv-bad-border)" />
    <text x="62" y="43" text-anchor="middle" fill="var(--bv-bad-ink)" font-size="11" font-weight="700">AS-IS</text>
    <text x="102" y="44" fill="var(--bv-ink)" font-size="13" font-weight="600">한 쿼리에서 전부 합쳐 정렬</text>

    <rect x="36" y="72" width="312" height="74" rx="10" fill="var(--bv-bad-tint)" stroke="var(--bv-bad-border)" />
    <circle cx="36" cy="72" r="12" fill="var(--bv-bad)" />
    <text x="36" y="76" text-anchor="middle" fill="#ffffff" font-size="11" font-weight="700">1</text>
    <text x="192" y="100" text-anchor="middle" fill="var(--bv-bad-ink)" font-size="12.5" font-weight="700">261만 행 전체 조인 · 임시 공간 정렬</text>
    <text x="192" y="122" text-anchor="middle" fill="var(--bv-muted)" font-size="11.5">스물한 개만 필요한데 끝까지 다 줄 세운다</text>

    <text x="36" y="286" fill="var(--bv-bad-ink)" font-size="24" font-weight="700">11.37초</text>

    <!-- TO-BE Card -->
    <rect x="392" y="12" width="352" height="296" rx="14" fill="var(--bv-group)" stroke="var(--bv-border)" />
    <rect x="408" y="28" width="64" height="22" rx="6" fill="var(--bv-good-tint)" stroke="var(--bv-good-border)" />
    <text x="440" y="43" text-anchor="middle" fill="var(--bv-good-ink)" font-size="11" font-weight="700">TO-BE</text>
    <text x="482" y="44" fill="var(--bv-ink)" font-size="13" font-weight="600">역할을 나눈 2단계 조회</text>

    <rect x="412" y="72" width="312" height="74" rx="10" fill="var(--bv-good-tint)" stroke="var(--bv-good-border)" />
    <circle cx="412" cy="72" r="12" fill="var(--bv-good)" />
    <text x="412" y="76" text-anchor="middle" fill="#ffffff" font-size="11" font-weight="700">1</text>
    <text x="568" y="100" text-anchor="middle" fill="var(--bv-good-ink)" font-size="12.5" font-weight="700">정렬 인덱스에서 상위 21개 ID만 확정</text>
    <text x="568" y="122" text-anchor="middle" fill="var(--bv-muted)" font-size="11.5">스물한 개가 채워지면 그 자리에서 즉시 멈춘다</text>

    <text x="412" y="286" fill="var(--bv-good-ink)" font-size="24" font-weight="700">143.94ms</text>
  </svg>
</figure>
```

## 5. 단계별 소요 시간 분할 막대 (Stage Breakdown Bar — 새로 생긴 비용 포함)

전환 후 새로 추가된 단계(예: 자체 웜업, 입력 파일 생성)까지 숨기지 않고 시간축 위에 나란히 분할해 보여 줄 때 사용합니다.

```html
<figure class="bv-figure">
  <div class="bv-header">
    <p class="bv-title">전환 전후 단계별 소요 시간 비교</p>
    <p class="bv-subtitle">새로 추가된 예열 구간을 포함하더라도 전체 안정화 시간과 초기 지연이 함께 줄어듭니다.</p>
  </div>
  <svg class="bv-svg" viewBox="0 0 760 220" role="img" aria-label="전환 전과 전환 후의 단계별 소요 시간 분할 막대 비교">
    <!-- Time Axis -->
    <g fill="var(--bv-muted)" font-size="11.5" text-anchor="middle">
      <text x="120" y="22">0초</text>
      <text x="320" y="22">10초</text>
      <text x="520" y="22">20초</text>
      <text x="620" y="22">25초</text>
    </g>
    <g stroke="var(--bv-grid)" stroke-width="1">
      <line x1="120" y1="30" x2="120" y2="196" />
      <line x1="320" y1="30" x2="320" y2="196" />
      <line x1="520" y1="30" x2="520" y2="196" />
      <line x1="620" y1="30" x2="620" y2="196" />
    </g>

    <!-- Before Row -->
    <text x="20" y="72" fill="var(--bv-ink)" font-size="13" font-weight="700">전환 전</text>
    <text x="20" y="92" fill="var(--bv-muted)" font-size="12">총 22.6초</text>
    <rect x="120" y="50" width="270" height="54" rx="6" fill="var(--bv-node)" stroke="var(--bv-border-strong)" />
    <text x="255" y="74" text-anchor="middle" fill="var(--bv-ink)" font-size="12" font-weight="600">앱 기동 (13.5초)</text>
    <text x="255" y="92" text-anchor="middle" fill="var(--bv-muted)" font-size="11">일반 클래스 로딩</text>
    <rect x="392" y="50" width="182" height="54" rx="6" fill="var(--bv-bad-tint)" stroke="var(--bv-bad-border)" />
    <text x="483" y="74" text-anchor="middle" fill="var(--bv-bad-ink)" font-size="12" font-weight="700">실트래픽 불안정 (9.1초)</text>
    <text x="483" y="92" text-anchor="middle" fill="var(--bv-bad-ink)" font-size="11">p95 2,556ms · 160건 누락</text>

    <!-- After Row -->
    <text x="20" y="152" fill="var(--bv-ink)" font-size="13" font-weight="700">전환 후</text>
    <text x="20" y="172" fill="var(--bv-good-ink)" font-size="12" font-weight="600">총 18.5초</text>
    <rect x="120" y="130" width="174" height="54" rx="6" fill="var(--bv-node)" stroke="var(--bv-border-strong)" />
    <text x="207" y="154" text-anchor="middle" fill="var(--bv-ink)" font-size="12" font-weight="600">AOT 기동 (8.7초)</text>
    <text x="207" y="172" text-anchor="middle" fill="var(--bv-muted)" font-size="11">-4.8초 단축</text>
    <rect x="296" y="130" width="90" height="54" rx="6" fill="var(--bv-group)" stroke="var(--bv-border-strong)" />
    <text x="341" y="154" text-anchor="middle" fill="var(--bv-ink)" font-size="11.5" font-weight="600">자체 웜업</text>
    <text x="341" y="172" text-anchor="middle" fill="var(--bv-muted)" font-size="10.5">Readiness 503</text>
    <rect x="388" y="130" width="102" height="54" rx="6" fill="var(--bv-good-tint)" stroke="var(--bv-good-border)" />
    <text x="439" y="154" text-anchor="middle" fill="var(--bv-good-ink)" font-size="11.5" font-weight="700">개방 즉시 안정</text>
    <text x="439" y="172" text-anchor="middle" fill="var(--bv-good-ink)" font-size="10.5">p95 33ms · 누락 0</text>
  </svg>
</figure>
```

## 6. 병렬 워커·스레드 대기 타임라인 히트맵 (Concurrency Wait Timeline)

여러 워커나 트랜잭션이 하나의 행 락·용량 상한 앞에서 동시에 줄지어 멈춰 서는 현상을 시각화할 때 사용합니다.

```html
<figure class="bv-figure">
  <div class="bv-header">
    <p class="bv-title">단일 행 락 앞에서의 워커 4개 대기 타임라인</p>
    <p class="bv-subtitle">한 줄이 워커 하나입니다. 워커를 늘릴수록 실제 작업보다 빨간 잠금 대기 칸이 길어집니다.</p>
  </div>
  <svg class="bv-svg" viewBox="0 0 760 210" role="img" aria-label="4개의 비동기 워커가 동일 쿠폰 행을 갱신할 때 한 워커가 쓰는 동안 나머지 세 워커가 행 락 대기에 갇히는 타임라인 히트맵">
    <!-- Worker 1 -->
    <text x="72" y="48" text-anchor="end" fill="var(--bv-muted)" font-size="12">워커 1</text>
    <rect x="88" y="34" width="60" height="20" rx="4" fill="var(--bv-good)" />
    <rect x="152" y="34" width="180" height="20" rx="4" fill="var(--bv-bad)" opacity="0.85" />
    <rect x="336" y="34" width="60" height="20" rx="4" fill="var(--bv-good)" />
    <rect x="400" y="34" width="180" height="20" rx="4" fill="var(--bv-bad)" opacity="0.85" />
    <!-- Legend -->
    <rect x="88" y="176" width="14" height="14" rx="3" fill="var(--bv-good)" />
    <text x="108" y="188" fill="var(--bv-muted)" font-size="12">실제 DB 쓰기 실행</text>
    <rect x="236" y="176" width="14" height="14" rx="3" fill="var(--bv-bad)" opacity="0.85" />
    <text x="256" y="188" fill="var(--bv-bad-ink)" font-size="12" font-weight="600">같은 행 락이 풀리기를 기다리는 시간</text>
  </svg>
</figure>
```
