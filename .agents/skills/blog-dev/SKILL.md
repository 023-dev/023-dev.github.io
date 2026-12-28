---
name: blog-dev
description: Use when building or modifying features, layouts, components, styles, OG images, or scripts in this Astro blog.
---

# 블로그 개발 스킬

이 Astro 블로그의 UI, 레이아웃, 컴포넌트, 스타일, 검색, OG 이미지, 빌드 파이프라인을 개발하거나 수정할 때 사용한다.

## 시작 전 확인

1. [references/lessons.md](references/lessons.md)를 읽어 누적된 개발·디자인 피드백을 확인한다.
2. `docs/blog-guide/style.md`와 `docs/blog-guide/media.md`를 읽어 컬러 토큰·타이포그래피·레이아웃·미디어 규격을 확인한다.
3. 변경 범위에 해당하는 핵심 파일을 먼저 읽는다.
   - 메타/공통 스타일: `src/components/BaseHead.astro`, `src/styles/global.css`, `src/styles/openai-blog.css`
   - 레이아웃: `src/layouts/BaseLayout.astro`, `src/layouts/BlogPost.astro`
   - 콘텐츠 스키마: `src/content/config.ts`
   - 라우트: `src/pages/index.astro`, `src/pages/blog/[...slug].astro`, `src/pages/tags/[tag].astro`, `src/pages/rss.xml.js`

## 개발 원칙

1. **최소 변경**: 요청과 직접 관련된 파일만 수정한다. 기존 스타일과 네이밍 규칙을 따른다.
2. **테마 호환성**: 라이트/다크 테마(`document.documentElement.dataset.theme`) 모두에서 깨지지 않게 CSS 변수를 사용한다.
3. **비공개 글 계약 유지**: 목록, 태그, 검색(Pagefind), RSS, sitemap, OG 라우트에서 `visible: false` 글이 새어 나가지 않도록 필터를 유지한다.
4. **반응형 확인**: 데스크톱과 모바일 뷰포트 모두를 고려한다. UI 변경이 크면 브라우저에서 직접 확인한다.
5. **SEO 계약 유지**: `title`, `description`, `canonical`, `og:*`, H1 구조에 영향을 주는 변경이면 `.agents/skills/seo/SKILL.md` 기준을 교차 확인한다.

## 완료 전 검증

1. `npm run build`를 실행해 Astro 빌드와 Pagefind 인덱싱이 모두 성공하는지 확인한다.
2. `npm run verify -- --check-dist`를 실행해 콘텐츠·이미지·비공개 글 노출을 검증한다.
3. `git status --short`로 의도하지 않은 파일 변경이 없는지 확인한다.
