# 023-dev.github.io 블로그 하네스 지침

이 문서는 이 Astro 기술 블로그 저장소의 공통 규칙과 자기진화(피드백 반영) 프로토콜을 정의한다.

## 1. 프로젝트 계약

- **멀티 에이전트 호환(SSOT)**: `AGENTS.md`와 `.agents/skills/`를 단일 원본으로 유지한다. Claude Code는 `CLAUDE.md`(`@AGENTS.md`)와 `.claude/skills` 심볼릭 링크로 동일 구성을 공유한다.
- **프레임워크**: Astro 5 (`@astrojs/mdx`, `@astrojs/react`, `@astrojs/sitemap`, `@astrojs/rss`, Tailwind CSS v4, Pagefind)
- **공개 주소**: `https://023-dev.github.io` (`astro.config.mjs`)
- **콘텐츠 경로**: `src/content/blog/<category>/<slug>/index.md` (또는 `.mdx`)
- **블로그 스타일·콘텐츠 기준 문서**: `docs/blog-guide/` (`README.md`, `content.md`, `writing-principles.md`, `media.md`, `style.md`)를 콘텐츠·문체·미디어·UI 디자인의 기준으로 참조한다.
- **Frontmatter 스키마** (`src/content/config.ts`):
  - `title` (필수, string)
  - `date` (필수, date)
  - `tags` (배열, 기본 `[]`)
  - `series` (선택, string)
  - `heroImage` (선택, 상대 경로 이미지 예: `"./thumbnail.png"`)
  - `visible` (boolean, 기본 `true`)
- **비공개 글 보호**: `visible: false`인 글은 홈, 태그, 글 상세, RSS, sitemap 어디에도 노출하지 않는다.
- **작업 트리 보호**: 기존 미커밋 파일과 사용자가 수정 중인 글은 요청 없이 건드리지 않는다.

## 2. 스킬 라우팅

작업 의도에 맞는 스킬을 먼저 읽고 절차를 따른다.

| 작업 유형 | 사용할 스킬 |
| --- | --- |
| 새 글 작성, 초안 다듬기, 시리즈 글 구성 | `.agents/skills/blog-write/SKILL.md` |
| 다이어그램, 아키텍처 도식, 차트, Good/Bad 비교 UI 제작 | `.agents/skills/blog-visual/SKILL.md` |
| 글 검토, 기술 정확성·가독성 비평 | `.agents/skills/blog-review/SKILL.md` |
| 레이아웃, 컴포넌트, 스타일, OG, 검색 등 기능 개발 | `.agents/skills/blog-dev/SKILL.md` |
| SEO 감사 및 메타·구조화 데이터 점검 | `.agents/skills/seo/SKILL.md` |
| 사용자 지적·피드백을 규칙과 스킬에 영구 반영 | `.agents/skills/blog-evolve/SKILL.md` |

## 3. 기본 품질 게이트

글을 작성하거나 블로그 코드를 수정한 뒤에는 완료 보고 전에 검증을 실행한다.

1. 콘텐츠·이미지·비공개 노출 검사: `npm run verify`
2. 코드·레이아웃·설정 변경 시 프로덕션 빌드까지 확인: `npm run build && npm run verify -- --check-dist`
3. 검증이 실패하면 원인을 수정한 뒤 다시 실행한다. 실패한 상태로 완료 보고하지 않는다.

## 4. 리뷰 분리 원칙

- 중요한 글을 발행하기 전이나 사용자가 검토를 요청하면, 작성 맥락과 분리된 리뷰 관점(`.agents/skills/blog-review/SKILL.md`)으로 점검한다.
- 필요하면 별도 서브에이전트에 리뷰를 위임해 자기 편향을 줄인다.

## 5. 자기진화 프로토콜 (제안 후 승인)

사용자가 문체, 글 구조, 디자인, 코드 스타일, 작업 방식에 대해 지적하거나 교정하면 다음 절차를 따른다.

1. 먼저 현재 작업의 수정 사항을 반영한다.
2. 해당 지적이 앞으로도 반복 적용할 가치가 있는 규칙이라면, 답변 끝에 **규칙 반영 제안**을 제시한다.
   - 반영 대상 파일 (`AGENTS.md` 또는 해당 스킬의 `references/lessons.md`)
   - 추가 또는 수정할 규칙 초안 (1~2줄)
3. **사용자가 승인한 경우에만** 규칙·스킬 파일을 수정한다. 승인 없이 임의로 수정하지 않는다.
4. 규칙이 늘어나 충돌하거나 중복되면 `.agents/skills/blog-evolve/SKILL.md` 절차에 따라 통합·정리한다.
