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
3. **의미 색상 고정 (단일 시퀀스는 100% 무채색 · 비교·장애 지점만 색상 강조, 초록색 금지)**:
   - **단일 동작·구조 시퀀스 도식 100% 무채색 원칙**: 단일 방식의 구조나 시간순 동작 원리만 설명하는 정적 시퀀스 다이어그램(`ByteByteGo` 스타일 라이프라인 도식 포함)에서는 최종 채택한 도구(`ShedLock` 등)라 하더라도 파란색을 쓰지 않고, 액터 헤더·라이프라인·점유 막대·요청/응답 화살표·하단 요약줄까지 **100% 무채색**(`var(--bv-group)`, `var(--bv-node)`, `var(--bv-border)`, `var(--bv-border-strong)`, `var(--bv-ink)`, `var(--bv-muted)`)으로 통일한다. 또한 시간순 흐름이나 장애 전이는 텍스트가 자동 교체되는 깜빡임 카드보다 한눈에 인과가 읽히는 **정적 시퀀스 다이어그램**을 우선 사용한다.
   - **Good / Do / After (`AS-IS vs TO-BE` 병렬 비교 한정)**: 초록색을 쓰지 않고 **Grok Blue** (`var(--bv-good)` Light `#1A87FF` / Dark `#3B9EFF`, 텍스트 `var(--bv-good-ink)`, 틴트 `var(--bv-good-tint)` Light `#EDF4FF` / Dark `#15253A`, 보더 `var(--bv-good-border)`)를 쓰되, 한 도식 안에서 `AS-IS`와 `TO-BE`를 나란히 비교할 때 달라진 핵심 해결 지점 1~2곳과 최종 개선 수치에만 제한적으로 사용한다.
   - **Bad / Don't / Blocked (병목·장애 발생 지점 한정)**: 절제된 **Grok Red** (`var(--bv-bad)` Light `#D94440` / Dark `#FF827E`, 틴트 `var(--bv-bad-tint)` Light `#FDF3F3` / Dark `#442D2B`, 보더 `var(--bv-bad-border)` Light `#F2C6C5` / Dark `#593534`)는 정상 흐름(무채색)과 대비되도록 실제 병목·차단·세션 단절·장애가 발생하는 구간과 작은 `AS-IS` 배지에만 제한적으로 사용한다. 카드 전체를 붉은 배경으로 덮거나 단색 빨간 알약 버튼을 헤더에 쓰지 않는다.
   - **인접 도식 간 중복 금지**: 바로 앞 시퀀스 다이어그램이나 마크다운 비교 표가 이미 설명한 3단 구성·동작 흐름을 같은 섹션 아래 요약 카드나 정적 아키텍처 `<figure>`로 다시 반복하지 않는다. 도식마다 고유한 정보를 하나씩만 맡긴다.
4. **시각 문법 (Grok News + Buzzvil Tech 전달력 결합)**:
   - 둥근 중첩 카드(`rx="12"`~`"16"`), 얇은 `1px` 저대비 보더(`var(--bv-border)`).
   - 관계·제약 화살표는 점선(`stroke-dasharray="2 6" stroke-linecap="round"`)과 짧은 상태 라벨(`Allowed: A → B`, `Blocked: B → A`)을 함께 쓴다.
   - **원형 번호 배지(`①`, `②`)와 본문 1:1 매핑**: 아키텍처나 `AS-IS / TO-BE` 비교 도식의 핵심 병목·전환 지점 모서리에 원형 번호 배지(`<circle>` + 숫자 `1`, `2`)를 달고, 도식 바로 아래 본문 문단에서 `(①)`, `(②)`로 1:1 대응해 독자의 시선을 안내한다. `AS-IS / TO-BE` 나란히 비교 카드 하단에는 최종 전후 수치(`11.37초` → `143ms`)를 큼직한 타이포그래피로 배치해 결론이 즉시 읽히게 한다.
   - **도식 안의 쉬운 일상어 캡션과 문체 일관성**: 도식 부제(`.bv-subtitle`)는 간결한 명사구 또는 본문 문체(`~합니다`)와 어색하지 않게 통일한다. 노드 제목은 짧은 명사(2~4단어)로 유지하되, 보조 줄에는 어려운 영문 예외명·클래스명 대신 `"서버가 아무리 빨라도 이만큼만 받아준다"`, `"지울 행이 0건인데 빈 구간까지 잠근다"`처럼 한눈에 이해되는 쉬운 한국어 설명을 적는다.
   - **물리적 시간과 대기를 그리는 차트 패턴**:
     - 단순 전후 막대뿐 아니라 **단계별 소요 시간 분할 막대(Stage Breakdown Bar)**를 활용해 `준비 | 새로 생긴 단계(예: 자체 웜업, 파일 생성) | 본 작업`처럼 새로 추가된 비용까지 숨기지 않고 시간축 위에 나란히 보여 준다.
     - 동시성 경합이나 스로틀링은 **병렬 워커·스레드 대기 타임라인 히트맵(Concurrency Wait Timeline)**으로 행(워커 1~N) × 시간축 위의 실행 구간(무채색)과 잠금·대기 구간(`var(--bv-bad)`)을 대비시켜 직관을 연다.
     - 추이·시계열 차트는 수평 그리드만 최소한으로 남기고, 별도 범례 상자 대신 끝점 마커나 변화 시점 위에 직접 숫자와 짧은 설명을 꽂는다.
5. **접근성**: 모든 `<svg>`에 `role="img"`와 `aria-label="핵심 내용 설명"`을 넣는다.

## 마크다운(`.md`) vs MDX(`.mdx`) 및 인터랙티브 시뮬레이터(`kciter.so` 스타일) 사용법

- **정적 구조 요약 도식 + 핵심 병목 인터랙티브 시뮬레이터 조합**:
  - 아키텍처 전체 윤곽(그리고 목록 `thumbnail.png` 생성 원본이 되는 첫 번째 `<figure class="bv-figure">`)은 한눈에 읽히는 인라인 SVG로 유지한다.
  - 글에서 독자가 직접 조건을 바꿔 보며 원리를 체감할 때 직관이 열리는 **가장 극적인 실험·장애·동시성 지점 1곳**은 `.mdx` 전환 후 `src/components/visual/simulators/` 아래의 React 인터랙티브 시뮬레이터(`<Component client:visible />`)로 배치한다.
  - 시뮬레이터는 `kciter.so/posts/the-expensive-main-thread/`처럼 **1) 상단 제목·부제 + 우측 실시간 핵심 지표 배지(`.bv-sim__stat`) → 2) `AS-IS / TO-BE` 모드 세그먼트 토글(`.bv-sim__modes`) + 장애·부하 트리거 버튼(`.bv-sim__actions`) → 3) 시각 스테이지(`.bv-sim__stage`) → 4) 지금 무엇이 일어났는지 일상어로 풀어 주는 하단 상태 설명줄(`.bv-sim__log`)**의 절제된 4단 구조를 따르며, 모든 색상은 `--bv-*` CSS 변수를 사용해 라이트/다크 테마에 자동 대응한다.
- **일반 `.md` / `.mdx` 내 `<figure class="bv-figure">` 인라인 SVG 파싱 규칙**:
  - `<figure class="bv-figure">`와 인라인 `<svg class="bv-svg" ...>`를 사용할 때는 내부 빈 줄을 두지 않고 들여쓰기를 3칸 이하로 유지한다. `.mdx` 안에 raw SVG를 둘 때는 HTML 주석(`<!-- -->`) 대신 주석을 생략하거나 JSX 주석(`{/* */}`)을 쓰고, 모든 태그(`rect`, `line`, `circle`, `path`)를 self-closing(`/>`)으로 닫아 MDX JSX 파서와 100% 호환되게 유지한다.

## 작성 후 검증

1. `npm run verify`를 실행해 마크다운 오류, `.md` 도식 내 빈 줄·들여쓰기 위반, 깨진 참조가 없는지 확인한다.
2. 배포 전 `npm run build && npm run verify -- --check-dist`를 실행해 빌드된 HTML(`dist/`)에서 SVG 태그가 코드블록으로 누출되지 않았는지와 라이트/다크 토큰 정합성을 검증한다.
