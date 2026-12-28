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
