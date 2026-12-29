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
3. **의미 색상 고정 (초록색 금지, Grok News 3축 팔레트)**:
   - **기본 노드·외곽 그룹·일반 연결선(Allowed/중립 흐름)**: 바깥 그룹 카드(`AS-IS / TO-BE` 외곽 박스 포함)는 항상 무채색(`var(--bv-group)` 배경 + `var(--bv-border)` 보더)으로 두고, 내부 기본 노드는 `var(--bv-node)`, 일반 연결선은 회색 점선(`var(--bv-muted)`)을 써서 화면을 차분하게 유지한다. 카드 전체를 붉은 배경(`var(--bv-bad-tint)`)으로 덮거나 단색 빨간 알약 버튼을 헤더에 쓰지 않는다.
   - **Good / Do / After / 핵심 강조**: 초록색을 쓰지 않고 **Grok Blue** (`var(--bv-good)` Light `#1A87FF` / Dark `#3B9EFF`, 텍스트 `var(--bv-good-ink)`, 틴트 `var(--bv-good-tint)` Light `#EDF4FF` / Dark `#15253A`, 보더 `var(--bv-good-border)`)로 핵심 노드 1~2곳과 작은 상태 배지·최종 결과만 강조한다.
   - **Bad / Don't / Blocked**: 절제된 **Grok Red** (`var(--bv-bad)` Light `#D94440` / Dark `#FF827E`, 틴트 `var(--bv-bad-tint)` Light `#FDF3F3` / Dark `#442D2B`, 보더 `var(--bv-bad-border)` Light `#F2C6C5` / Dark `#593534`)를 병목·차단 노드와 작은 `AS-IS` 배지에만 제한적으로 사용한다.
4. **시각 문법 (Grok News + Buzzvil Tech 전달력 결합)**:
   - 둥근 중첩 카드(`rx="12"`~`"16"`), 얇은 `1px` 저대비 보더(`var(--bv-border)`).
   - 관계·제약 화살표는 점선(`stroke-dasharray="2 6" stroke-linecap="round"`)과 짧은 상태 라벨(`Allowed: A → B`, `Blocked: B → A`)을 함께 쓴다.
   - **원형 번호 배지(`①`, `②`)와 본문 1:1 매핑**: 아키텍처나 `AS-IS / TO-BE` 비교 도식의 핵심 병목·전환 지점 모서리에 원형 번호 배지(`<circle>` + 숫자 `1`, `2`)를 달고, 도식 바로 아래 본문 문단에서 `(①)`, `(②)`로 1:1 대응해 독자의 시선을 안내한다. `AS-IS / TO-BE` 나란히 비교 카드 하단에는 최종 전후 수치(`11.37초` → `143ms`)를 큼직한 타이포그래피로 배치해 결론이 즉시 읽히게 한다.
   - **도식 안의 쉬운 일상어 캡션과 평서체 통일**: 도식 부제(`.bv-subtitle`)는 본문과 동일한 `~다` 평서체(또는 간결한 명사구)로 작성하며 `~합니다/바꿉니다` 경어체를 섞지 않는다. 노드 제목은 짧은 명사(2~4단어)로 유지하되, 보조 줄에는 어려운 영문 예외명·클래스명 대신 `"서버가 아무리 빨라도 이만큼만 받아준다"`, `"지울 행이 0건인데 빈 구간까지 잠근다"`처럼 한눈에 이해되는 쉬운 한국어 설명을 적는다.
   - **물리적 시간과 대기를 그리는 차트 패턴**:
     - 단순 전후 막대뿐 아니라 **단계별 소요 시간 분할 막대(Stage Breakdown Bar)**를 활용해 `준비 | 새로 생긴 단계(예: 자체 웜업, 파일 생성) | 본 작업`처럼 새로 추가된 비용까지 숨기지 않고 시간축 위에 나란히 보여 준다.
     - 동시성 경합이나 스로틀링은 **병렬 워커·스레드 대기 타임라인 히트맵(Concurrency Wait Timeline)**으로 행(워커 1~N) × 시간축 위의 실행 구간(무채색)과 잠금·대기 구간(`var(--bv-bad)`)을 대비시켜 직관을 연다.
     - 추이·시계열 차트는 수평 그리드만 최소한으로 남기고, 별도 범례 상자 대신 끝점 마커나 변화 시점 위에 직접 숫자와 짧은 설명을 꽂는다.
5. **접근성**: 모든 `<svg>`에 `role="img"`와 `aria-label="핵심 내용 설명"`을 넣는다.

## 마크다운(`.md`) vs MDX(`.mdx`) 사용법

- **일반 `.md` 글**: `<figure class="bv-figure">`와 인라인 `<svg class="bv-svg" ...>` 또는 `.bv-grid-2` / `.bv-card` 마크업을 바로 삽입한다.
  - **필수 파싱 규칙 (빈 줄·4칸 들여쓰기 금지)**: `.md` 파일의 `<figure>...</figure>` 블록 내부에는 **빈 줄을 한 줄도 넣지 않고, 들여쓰기는 최대 2~3칸(4칸 이상 금지)**으로 작성한다. 빈 줄이 들어가면 CommonMark HTML 블록이 중간에 닫히고, 이어지는 4칸 들여쓰기 `<rect>`·`<text>` 줄이 마크다운 코드블록(`<pre><code>`)으로 변환되어 SVG가 깨진다.
- **`.mdx` 글**: `src/components/visual/VisualFigure.astro`를 import해 `<VisualFigure title="..." subtitle="...">`로 감싼다.

## 작성 후 검증

1. `npm run verify`를 실행해 마크다운 오류, `.md` 도식 내 빈 줄·들여쓰기 위반, 깨진 참조가 없는지 확인한다.
2. 배포 전 `npm run build && npm run verify -- --check-dist`를 실행해 빌드된 HTML(`dist/`)에서 SVG 태그가 코드블록으로 누출되지 않았는지와 라이트/다크 토큰 정합성을 검증한다.
