---
name: blog-review
description: Use when reviewing a blog post draft or published article for technical accuracy, structure, readability, and publishing readiness.
---

# 블로그 리뷰 스킬

작성된 글의 품질을 편집자·독자 관점에서 점검할 때 사용한다. 작성 맥락과 분리해 객관적으로 검토하며, 큰 글은 별도 리뷰어 서브에이전트에 위임할 수 있다.

## 시작 전 확인

1. [references/lessons.md](references/lessons.md)와 [blog-write lessons](../../blog-write/references/lessons.md)를 읽는다.
2. `docs/blog-guide/content.md`, `docs/blog-guide/writing-principles.md`, `docs/blog-guide/media.md`의 구조·라이팅 원칙·미디어 기준을 확인한다.
3. 검토 대상 글과 같은 폴더의 이미지 목록을 확인한다.

## 검토 기준

1. **기술 정확성과 근거**
   - 수치, 용어, 코드 스니펫, 설정값에 모순이나 오타가 없는가?
   - 측정 환경(부하 조건, 하드웨어, 버전) 없이 결과만 단정하지 않는가?
2. **구조와 논리 흐름**
   - 도입부에서 이 글을 읽어야 할 이유(문제·결론)가 바로 드러나는가?
   - H2/H3 계층이 자연스럽고 목차(TOC)만 봐도 흐름이 이해되는가?
3. **가독성과 문체**
   - 어미(경어체/평서체)가 글 전체에서 일관적인가?
   - 중복 설명, 불필요한 수식어, 너무 긴 문단이 없는가?
4. **발행 준비 상태**
   - frontmatter(`title`, `date`, `tags`, `visible`, `heroImage`)가 스키마와 일치하는가?
   - 본문 이미지 파일이 실제로 존재하고 `alt` 설명이 비어 있지 않은가?
   - 깨진 링크나 임시 메모(`[TODO]` 등)가 남아 있지 않은가?

## 출력 형식

리뷰 결과는 심각도 순(`High` / `Medium` / `Low`)으로 정리한다. 각 항목에는 다음을 포함한다.

- 위치 (줄 번호 또는 섹션명)
- 문제점 (사실 기반)
- 구체적 수정 제안

사용자가 수정을 요청하기 전에는 원문을 임의로 고치지 않는다.
