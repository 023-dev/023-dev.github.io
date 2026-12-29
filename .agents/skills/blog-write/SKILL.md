---
name: blog-write
description: Use when drafting, structuring, or rewriting technical blog posts in this Astro blog (src/content/blog).
---

# 블로그 글쓰기 스킬

이 저장소(`023-dev.github.io`)의 기술 블로그 글을 작성하거나 다듬을 때 사용한다.

## 시작 전 확인

1. [references/lessons.md](references/lessons.md)를 읽어 누적된 사용자 피드백과 문체 규칙을 확인한다.
2. `docs/blog-guide/content.md`, `docs/blog-guide/writing-principles.md`, `docs/blog-guide/media.md`를 읽어 글 구조·라이팅 원칙(`Incorrect`/`Correct` 예시)·미디어 기준을 확인한다.
3. `src/content/config.ts`에서 최신 frontmatter 스키마를 확인한다.
4. 같은 카테고리 또는 같은 `series`의 최근 글 1편을 읽어 톤과 구성을 맞춘다.

## 4단계 작성 워크플로

### 1단계: 필요한 정보 먼저 확인하기

초안을 바로 쓰지 않고 아래 정보가 충분한지 확인한다. 사용자 요청이나 소스 자료에 빠진 핵심 항목이 있으면 먼저 짧게 질문한다.

| 항목 | 확인 질문 | 예시 |
| --- | --- | --- |
| **주제 / 프로젝트** | 어떤 기능·장애·기술을 다루는가? | 북적 장바구니 동시성, Redis Pub/Sub 알림 |
| **글의 목적** | 독자가 이 글을 읽고 무엇을 얻어야 하는가? | 분산 환경 중복 생성 방지 패턴 이해 |
| **대상 독자** | 누가 읽는가? | 백엔드 주니어~미들 개발자, 채용 담당자 |
| **디테일 수준** | 개념 요약인가, 코드·실측 포함 딥다이브인가? | 프로덕션 코드와 전후 수치 포함 딥다이브 |
| **소스 자료** | 참고할 코드, PR, 로그, 벤치마크가 있는가? | 로컬 코드베이스, 테스트 결과, 기존 메모 |

### 2단계: 글 구조 결정 및 `(required)` 섹션 규칙

`docs/blog-guide/content.md`의 유형(엔지니어링 딥다이브 vs 짧은 구현기)에 맞춰 목차를 정한다.

- **`(required)` 섹션** (도입 문제·맥락, 핵심 해결/코드, 실측 결과·결론): 소스 자료가 부족해도 반드시 초안에 포함한다. 확인되지 않은 수치·환경은 추측하지 않고 `[실측값 필요]` 또는 `[확인 필요]`로 표시한다.
- **선택 섹션** (대안 비교, 부가 배경, 후속 과제 등): 소스 자료에 근거가 없으면 빈 섹션을 남기거나 추측으로 채우지 말고 초안에서 제외한다.

### 3단계: 원칙 기반 초안 작성

- **파일 경로**: `src/content/blog/<category>/<slug>/index.md` (Astro/React 컴포넌트가 필요할 때만 `.mdx`)
- **이미지·미디어**: 글과 같은 폴더의 상대 경로 이미지(`heroImage: "./thumbnail.png"`)를 사용하되, 아키텍처·모듈 경계·Good/Bad 비교·수치 그래프는 `.agents/skills/blog-visual/SKILL.md`에 따라 라이트/다크 대응 UI(인라인 SVG/HTML)로 제작한다.
- **필수 frontmatter**:
  ```yaml
  ---
  visible: true
  title: "한 호흡에 읽히는 단일 명제·역설·행동 (12~26자 권장, 최대 30자 이내)"
  description: "제목에서 덜어낸 규모·핵심 메커니즘·전후 수치를 담은 1~2문장 요약"
  heroImage: "./thumbnail.png"
  date: YYYY-MM-DD HH:MM:SS
  tags:
    - 태그1
  ---
  ```
- **제목과 `description` 역할 분리 (`docs/blog-guide/content.md` §3)**: 제목에 여러 사건(`A하고 B하는...`), 구현 도구명, 전후 수치 여러 개, 대시(`—`) 부제를 한꺼번에 우겨 넣지 않는다. `kciter.so`·`toss.tech`·`grok.com/news`처럼 제목은 단 하나의 중심 화두(① 본질 선언형, ② 일상어 행동·구축형, ③ 역설 질문형, ④ 핵심 화두:단일 증거형)로 짧게 치고, 세부 조건과 수치는 `description`에 위임한다.
- 아직 초안 단계이거나 발행 전이면 `visible: false`로 시작한다.
- **근거 없는 수치 금지**: 벤치마크, TPS, p95, 에러율, 데이터 규모는 확인한 값만 쓴다. 외부 독자에게 의미 없는 내부 PR 번호, 마이그레이션 번호(`V92`), 전체 테스트 통과 개수는 본문에 노출하지 않는다.
- **문체와 산문 호흡**: 한 글 안에서 어미를 섞지 않고 **담백한 `~다` 평서체 산문**(`kciter.so` · `good-api` 스타일)으로 통일한다. 개조식 불릿 나열, 습관적인 `---` 구분선, 의무적인 `한계와 트레이드오프`·`실무 체크리스트`·`하단 PR 요약표` 부록을 쓰지 않고, 문단 간 질문·인과 브릿지와 본문 속 트레이드오프 서술, 각주(`[^1]`), 에세이형 `## 마치며`로 완성한다 (`docs/blog-guide/content.md`, `writing-principles.md` 준수).

### 4단계: 자체 점검 및 검증

1. `npm run verify`를 실행해 frontmatter와 이미지 경로 누락이 없는지 확인한다.
2. 사용자가 발행 전 점검을 원하면 `blog-review` 스킬을 이어서 실행한다.
