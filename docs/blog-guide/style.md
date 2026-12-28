# 스타일 가이드 (Style & Design System)

`https://grok.com/news/`에서 측정한 실제 디자인 토큰과 레이아웃 수치를 `023-dev.github.io`에 적용하기 위한 CSS/컴포넌트 명세입니다.

## 1. 컬러 시스템

순백(`#FFFFFF`)과 순흑(`#000000`)의 강한 대비 대신, 따뜻한 오프화이트 종이 톤과 깊은 차콜 잉크를 사용한다.

```css
:root {
  /* Light Theme (Grok News 기본) */
  --bg-page: #f8f8f6;          /* rgb(248, 248, 246) - 페이지 기본 배경 */
  --bg-surface: #f2f0ee;       /* rgb(242, 240, 238) - 피처드 카드, 차트 카드 배경 */
  --bg-card: #ffffff;          /* 미니 UI 시트, 다이어그램 노드 배경 */
  --bg-code-inline: #efeeeb;   /* 인라인 코드 배경 */
  --bg-pill-active: #eae9e5;   /* 선택된 필터 필 배경 */

  --ink-primary: #0a0a0a;      /* rgb(10, 10, 10) - 제목, 본문 */
  --ink-secondary: #52555a;    /* 보조 설명 */
  --ink-muted: #7d8187;        /* rgb(125, 129, 135) - 날짜, 요약, 메타데이터 */

  --border-subtle: rgba(10, 10, 10, 0.08);
  --border-strong: rgba(10, 10, 10, 0.16);

  --accent-primary: #0a0a0a;   /* 기본 CTA 버튼 배경 */
  --accent-ink: #ffffff;       /* 기본 CTA 버튼 텍스트 */
  --accent-data: #2563eb;      /* 차트·그래프 강조 포인트 */
}
```

### 다크 테마 대응 (`[data-theme="dark"]`)

기존 블로그의 테마 토글 계약을 유지하기 위해 다크 토큰을 대칭으로 매핑한다.

```css
:root[data-theme="dark"] {
  --bg-page: #111110;
  --bg-surface: #1a1a18;
  --bg-card: #222220;
  --bg-code-inline: #262624;
  --bg-pill-active: #2a2a27;

  --ink-primary: #f5f5f3;
  --ink-secondary: #b8bcc2;
  --ink-muted: #8b9098;

  --border-subtle: rgba(255, 255, 255, 0.1);
  --border-strong: rgba(255, 255, 255, 0.2);

  --accent-primary: #f5f5f3;
  --accent-ink: #111110;
  --accent-data: #60a5fa;
}
```

### 다이어그램·차트 시맨틱 색상 (`src/styles/blog-visual.css`)

- 초록색을 사용하지 않고 **무채색 화이트 노드 기본 + Grok Blue 핵심 강조 + 절제된 Red 차단** 3축으로 통일한다.
- **기본/중립 흐름**: 화이트 노드(`--bv-node`), 저대비 보더(`--bv-border`), 회색 점선(`--bv-muted`).
- **핵심 강조 (Good / Do / After / Primary)**: Grok Blue (`--bv-good: #1a87ff` / 다크 `#3b9eff`, 틴트 `#edf4ff` / 다크 `#15253a`, 보더 `#a6cbff` / 다크 `#254670`).
- **차단·오류 (Bad / Don't / Blocked)**: 절제된 Red (`--bv-bad: #d94440` / 다크 `#ff827e`, 틴트 `#fdf3f3` / 다크 `#442d2b`, 보더 `#f2c6c5` / 다크 `#593534`).

## 2. 타이포그래피

Grok News는 가변 산세리프(`xVf`, weight `525`, 타이트한 자간)와 `GeistMono`를 사용한다. 한국어·영문 혼용 기술 블로그에서는 `Pretendard Variable` + `Inter` 조합으로 동일한 시각 밀도를 재현한다.

```css
:root {
  --font-sans: "Pretendard Variable", "Inter", -apple-system, BlinkMacSystemFont, sans-serif;
  --font-mono: "Geist Mono", "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
}
```

### 타입 스케일

| 요소 | 크기 (Desktop) | 행간 (Line Height) | 굵기 (Weight) | 자간 (Letter Spacing) | 비고 |
| --- | --- | --- | --- | --- | --- |
| 인덱스 히어로 `H1` | `68px` (모바일 `40px`) | `1.02` (`69.4px`) | `550`~`600` | `-0.01em` (`-0.68px`) | `What’s new...` |
| 글 상세 `H1` | `52px` (모바일 `32px`) | `1.05` (`54.6px`) | `550`~`600` | `-0.01em` (`-0.52px`) | 중앙 정렬 |
| 섹션 제목 `H2` (목록) | `34px` | `1.15` (`39.1px`) | `550` | `-0.005em` | `66 posts, 6 products.` |
| 본문 소제목 `H2` | `24px` | `1.3` | `550`~`600` | `-0.01em` | 상단 마진 `48px` |
| 본문 소제목 `H3` | `19px` | `1.35` | `600` | `-0.005em` | 상단 마진 `32px` |
| 본문 문단 `p` | `16px` | `1.75` (`28px`) | `400` | `0` | 한글 가독성 최적 |
| 서브헤드 / 요약 | `16px` | `1.75` (`28px`) | `400` | `0` | `--ink-muted` |
| 메타 / 캡션 | `13px` | `1.5` (`19.5px`) | `500` | `0` | 카테고리는 대문자 `0.04em` |
| 인라인 코드 `code` | `14.4px` (`0.9em`) | `1.4` | `450` | `0` | 패딩 `2px 6px`, 라운드 `6px` |

## 3. 레이아웃 및 간격 시스템

| 토큰 | 값 | 용도 |
| --- | --- | --- |
| `--container-max` | `1200px` | 헤더, 히어로, 피처드 그리드, 아카이브 리스트, 푸터 |
| `--prose-max` | `720px` | 글 상세 본문 문단, 리스트, 표, 코드 블록 |
| `--media-breakout-max` | `816px` | 글 상세 `<figure>`(차트, 다이어그램, 대형 이미지) |
| `--header-height` | `57px` | 상단 고정 네비게이션 |
| `--page-gutter` | `24px` (sm 이상 `32px`) | 좌우 안전 여백 |
| `--section-gap` | `96px` (sm 이상 `128px`) | 주요 섹션 간 수직 여백 |

## 4. 핵심 컴포넌트 스펙

### 4.1 상단 헤더

- `position: fixed` (또는 `sticky`), `height: 57px`, `background: color-mix(in srgb, var(--bg-page) 88%, transparent)`, `backdrop-filter: blur(12px)`.
- 최상단에서는 `border-bottom: 1px solid transparent`, 스크롤 시 `var(--border-subtle)`로 전환한다.
- 좌측 브랜드 심볼, 중앙 텍스트 링크(`Blog`, `Series`, `Tags`, `About`), 우측 검색 버튼 + 테마 토글(pill 형태)로 배치한다.

### 4.2 피처드 카드 (1 + 3)

- **메인 피처드 (1개)**:
  - `background: var(--bg-surface)`, `border-radius: 20px`, 2열 그리드(`grid-template-columns: 1.25fr 1fr`, 모바일 1열).
  - 좌측에 썸네일, 우측에 충분한 패딩(`40px`)으로 메타·제목·요약·`Read →` 배치.
- **서브 피처드 (3개)**:
  - `grid-template-columns: repeat(3, 1fr)`, `gap: 24px`, 모바일 1열.
  - 카드 배경 없이 썸네일(`border-radius: 16px`, `background: var(--bg-surface)`) 아래에 메타 + 제목만 노출한다.

### 4.3 카테고리 필터 필 (Pill Tabs)

- 수평 나열(`gap: 6px`, 모바일 가로 스크롤).
- 비활성: 투명 배경, `--ink-muted`, `padding: 6px 14px`, `border-radius: 999px`.
- 활성: `background: var(--bg-pill-active)`, `color: var(--ink-primary)`, `font-weight: 550`.

### 4.4 아카이브 리스트 행

- 3열 그리드: `grid-template-columns: 140px 1fr 64px` (모바일은 1열 스택).
- 상단 `1px solid var(--border-subtle)`, 수직 패딩 `28px`.
- 호버 시 제목 색상 유지 + 우측 `Read` 텍스트 강조 또는 미세 이동(`translateX(2px)`).

### 4.5 본문 표 (Table)

- 외곽 보더와 세로선 없이 **수평 헤어라인(`1px solid var(--border-subtle)`)**만 사용한다.
- `th`: `font-weight: 500`, `color: var(--ink-muted)`, `font-size: 14px`, `padding: 12px 16px 12px 0`.
- `td`: `font-size: 15px`, `line-height: 1.6`, `padding: 16px 16px 16px 0`, `vertical-align: top`.

### 4.6 버튼 (CTA Pill)

- **Primary**: `background: var(--accent-primary)`, `color: var(--accent-ink)`, `border-radius: 999px`, `padding: 10px 20px`, `font-size: 14px`, `font-weight: 550`.
- **Secondary**: `background: transparent`, `border: 1px solid var(--border-strong)`, `color: var(--ink-primary)`, `border-radius: 999px`.
