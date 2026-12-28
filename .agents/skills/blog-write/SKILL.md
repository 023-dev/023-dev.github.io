---
name: blog-write
description: Use when drafting, structuring, or rewriting technical blog posts in this Astro blog (src/content/blog).
---

# 블로그 글쓰기 스킬

이 저장소(`023-dev.github.io`)의 기술 블로그 글을 작성하거나 다듬을 때 사용한다.

## 시작 전 확인

1. [references/lessons.md](references/lessons.md)를 읽어 누적된 사용자 피드백과 문체 규칙을 확인한다.
2. `docs/blog-guide/content.md`, `docs/blog-guide/writing-principles.md`, `docs/blog-guide/media.md`를 읽어 글 구조·라이팅 원칙·미디어 기준을 확인한다.
3. `src/content/config.ts`에서 최신 frontmatter 스키마를 확인한다.
4. 같은 카테고리 또는 같은 `series`의 최근 글 1편을 읽어 톤과 구성을 맞춘다.

## 파일 및 Frontmatter 규칙

- 경로: `src/content/blog/<category>/<slug>/index.md` (컴포넌트가 필요할 때만 `.mdx`)
- 이미지는 글과 같은 폴더에 두고 상대 경로로 참조한다 (예: `heroImage: "./thumbnail.png"`, `![설명](diagram.png)`).
- 필수 frontmatter:
  ```yaml
  ---
  visible: true
  title: "구체적인 제목"
  heroImage: "./thumbnail.png"
  date: YYYY-MM-DD HH:MM:SS
  tags:
    - 태그1
  series: "시리즈명" # 해당할 때만
  ---
  ```
- 아직 초안 단계이거나 발행 전이면 `visible: false`로 시작한다.

## 글 구성 및 작성 원칙

1. **문제와 맥락을 먼저 제시한다**: 어떤 환경(CPU, 메모리, 데이터 규모, 버전)에서 어떤 문제가 발생했는지 수치로 시작한다.
2. **단계적 전개**: 문제 상황 → 가설 → 시도와 코드/설정 → 실측 결과 → 트레이드오프 및 결론 순으로 전개한다.
3. **근거 없는 수치 금지**: 벤치마크, TPS, p95, 에러율, PR 번호, 파일 경로는 사용자가 제공했거나 실제 확인한 값만 쓴다. 없는 수치는 `[실측값 필요]`로 표시한다.
4. **코드와 시각화**: 핵심 변경 코드만 발췌하고, 복잡한 아키텍처나 전후 비교는 표나 다이어그램/이미지로 보완한다.
5. **문체 일관성**: 한 글 안에서 어미(`~합니다` 경어체 vs `~한다` 평서체)를 섞지 않는다. 개발기·트러블슈팅은 경어체를 기본으로 하고, 사용자가 다른 톤을 지정하면 따른다.

## 작성 후 검증

1. `npm run verify`를 실행해 frontmatter와 이미지 경로 누락이 없는지 확인한다.
2. 사용자가 발행 전 점검을 원하면 `blog-review` 스킬을 이어서 실행한다.
