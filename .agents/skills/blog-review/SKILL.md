---
name: blog-review
description: Use when reviewing a blog post draft or published article for technical accuracy, structure, readability, and publishing readiness.
---

# 블로그 리뷰 스킬

작성된 글의 품질을 편집자·독자 관점에서 점검할 때 사용한다. 작성 맥락과 분리해 객관적으로 검토하며, 큰 글은 별도 리뷰어 서브에이전트에 위임할 수 있다.

## 리뷰 철학: 체크리스트 강제 금지, 원칙 기반 자율 판단

잘 쓰인 글의 기준은 공통적이지만, 어색한 글의 문제는 매번 다르다. 체크리스트 항목마다 억지로 코멘트를 만들어 내지 말고, **원칙과 `Incorrect`/`Correct` 예시를 기준으로 독자 입장에서 실제로 걸리는 문제**만 짚는다.

## 4단계 리뷰 워크플로

### 1단계: 원칙과 기준 확인

1. [references/lessons.md](references/lessons.md)와 [blog-write lessons](../../blog-write/references/lessons.md)를 읽는다.
2. `docs/blog-guide/writing-principles.md`(8가지 원칙과 `Incorrect`/`Correct` 예시), `docs/blog-guide/content.md`, `docs/blog-guide/media.md`를 읽는다.
3. 검토 대상 글과 같은 폴더의 이미지·미디어 파일 목록을 확인한다.

### 2단계: 독자 관점 자율 탐색

글을 처음부터 끝까지 읽으며 아래 관점에서 실제로 이해를 방해하거나 신뢰를 떨어뜨리는 지점을 찾는다.

- **기술 정확성과 근거**: 수치, 용어, 코드, 설정값에 모순이나 오타가 있는가? 측정 환경 없이 결과만 단정하지 않았는가?
- **구조와 흐름**: 도입부에서 문제·핵심 가치가 바로 드러나는가? 소제목(`H2`/`H3`)만 훑어도 흐름이 예측되는가(`Predictable hint`)?
- **문장과 가독성**: 잡초 단어(`Weed cutting`), 소제목 반복·빈 문장(`Remove empty sentences`), 과도한 배경 설명(`Focus on key message`), 긴 호흡(`Easy to speak`), 근거 없는 단정(`Suggest over force`)이 있는가?
- **시각화 적절성**: 복잡한 구조나 전후 비교가 텍스트로만 길게 풀려 있어 `blog-visual` UI 도식이나 표로 바꾸면 훨씬 명확해질 부분이 있는가?

### 3단계: 이유와 수정 초안이 포함된 코멘트 생성

리뷰 결과는 심각도 순(`High` / `Medium` / `Low`)으로 정리한다. 각 항목에는 다음 3가지를 반드시 포함한다.

- **위치**: 줄 번호 또는 섹션명
- **문제와 근거**: 독자 입장에서 왜 어색한지 + 위반한 원칙명(예: `Weed cutting`, `Focus on key message`)
- **수정 초안**: 바로 교체할 수 있는 구체적인 대안 문장 또는 구조

문제가 없는 항목에 대해서는 억지 지적을 남기지 않는다.

### 4단계: 발행 준비 상태 최종 확인

마지막에 아래 기계적 항목만 짧게 확인한다.

- frontmatter(`title`, `date`, `tags`, `visible`, `heroImage`)가 스키마와 일치하는가?
- 본문 이미지 파일이 실제로 존재하고 `alt`/`aria-label` 설명이 비어 있지 않은가?
- 깨진 링크나 임시 메모(`[TODO]`, `[실측값 필요]`)가 남아 있지 않은가?

사용자가 수정을 요청하기 전에는 원문을 임의로 고치지 않는다.
