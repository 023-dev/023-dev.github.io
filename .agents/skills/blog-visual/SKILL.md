---
name: blog-visual
description: Use when creating Grok News-style UI diagrams, architecture maps, Good/Bad (Do/Don't) comparisons, or data charts in blog posts using theme-aware inline SVG/HTML instead of static images.
---

# 블로그 비주얼(다이어그램·차트 UI) 스킬

블로그 글 본문에 들어가는 아키텍처 다이어그램, 모듈 경계 도식, Good/Bad 비교 카드, 추이·비교 차트를 **정적 이미지(PNG) 대신 라이트/다크 자동 대응 UI(인라인 SVG + `.bv-*` 클래스)**로 제작할 때 사용한다.

## 시작 전 확인

1. [references/templates.md](references/templates.md)에서 컴포넌트·SVG 템플릿과 토큰 매핑을 확인한다.
2. 스타일 원본은 `src/styles/blog-visual.css`다. 하드코딩된 색상 대신 `--bv-*` CSS 변수를 사용한다.

## 핵심 디자인 규칙

1. **정적 이미지보다 UI 우선**: 캡처가 반드시 필요한 외부 툴 화면을 제외하고, 다이어그램·차트·비교 도식은 인라인 SVG 또는 `.bv-*` HTML 마크업으로 작성한다.
2. **라이트/다크 자동 대응**:
   - 모든 배경·보더·텍스트·화살표·배너는 `var(--bv-*)`를 사용한다.
   - Light 모드: 웜 서피스 `#F5F3F1`, 그룹 `#FAF9F7`, 노드 `#FFFFFF`, 차트 블루 `#1A87FF`.
   - Dark 모드: 딥 서피스 `#181715`, 그룹 `#201E1D`, 노드 `#272524`, 차트 블루 `#3B9EFF`.
3. **의미 색상 고정**:
   - **Good / Do / Allowed**: Toss `Do` 그린 (`var(--bv-good)` `#00AE75`, 텍스트 `var(--bv-good-ink)`, 틴트 `var(--bv-good-tint)`).
   - **Bad / Don't / Blocked**: Grok 레드 (`var(--bv-bad)` 다크 `#FF827E` / 라이트 `#D94440`, 배너 틴트 `var(--bv-bad-tint)` 다크 `#442D2B`, 보더 `var(--bv-bad-border)` 다크 `#593534`).
4. **시각 문법 (Grok News 스타일)**:
   - 둥근 중첩 카드(`rx="12"`~`"16"`), 얇은 `1px` 저대비 보더(`var(--bv-border)`).
   - 관계·제약 화살표는 점선(`stroke-dasharray="2 6" stroke-linecap="round"`)과 짧은 상태 라벨(`Allowed: A → B`, `Blocked: B → A`)을 함께 쓴다.
   - 차트는 수평 그리드만 최소한으로 남기고, 끝점에 원형 마커와 최종 수치를 직접 표기한다.
   - 노드 텍스트는 짧은 명사(2~4단어)로 유지한다.
5. **접근성**: 모든 `<svg>`에 `role="img"`와 `aria-label="핵심 내용 설명"`을 넣는다.

## 마크다운(`.md`) vs MDX(`.mdx`) 사용법

- **일반 `.md` 글**: `<figure class="bv-figure">`와 인라인 `<svg class="bv-svg" ...>` 또는 `.bv-grid-2` / `.bv-card` 마크업을 바로 삽입한다.
- **`.mdx` 글**: `src/components/visual/VisualFigure.astro`를 import해 `<VisualFigure title="..." subtitle="...">`로 감싼다.

## 작성 후 검증

1. `npm run verify`를 실행해 마크다운 오류나 깨진 참조가 없는지 확인한다.
2. 가능하면 `npm run build` 후 라이트/다크 테마 전환 시 텍스트 대비와 레이아웃이 깨지지 않는지 확인한다.
