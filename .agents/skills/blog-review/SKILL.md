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
- **제목·부제(`description`)·본문 부제목(`H2`·`H3`)과 서사 흐름**: 제목이 30자 이내 단일 화두로 압축되어 있는가? 카드 부제(`description`)가 키워드 나열이나 천편일률적인 `"~한 기록이다"` 초록 투에 갇히지 않고 45~85자 내외로 제목을 자연스럽게 받쳐 주는가? 본문 부제목(`H2`·`H3`)이 우측 TOC 한 줄에 들어오는 6~20자(최대 24자) 길이로 번호 없이 압축되어 있고, 동일 어미(`~하기`, `~이유`) 도배 없이 목차만으로 이야기가 이어지는가(`docs/blog-guide/content.md` §3~§4)? 섹션과 문단이 `---`로 단절되지 않고 질문·인과 브릿지(`Bridge transitions`)로 연결되는가?
- **산문 호흡과 문체**: `~다` 평서체 산문이 일관되게 유지되는가? 줄글로 풀어야 할 설명이 개조식 불릿이나 표 남발(`Prose over bullets`)로 딱딱하게 끊겨 있지 않은가? 내부 PR 번호·마이그레이션 버전·테스트 개수 나열이나 기계적인 체크리스트·요약표 부록(`Focus on key message`)이 남아 있지 않은가?
- **문장 가독성·일상어 풀이·역방향 경계**: 잡초 단어(`Weed cutting`), 소제목 동어반복(`Remove empty sentences`), 긴 호흡(`Easy to speak`), 독자가 헷갈리기 쉬운 지점에 대한 선제적 오해 해소(`Find hidden emotion`), 전문 용어 첫 등장 시 즉석 일상어 번역과 '이 해법이 맞지 않는 경우(안티 유스케이스)' 및 새로 생긴 부수 비용 공개(`Plain words & Clear boundaries`)가 갖춰져 있는가?
- **시각화 전달력**: 복잡한 구조, 병렬 락 대기 타임라인, 단계별 소요 시간 분할(새로 생긴 단계 포함)이 `blog-visual` UI 도식으로 직관화되어 있고, 핵심 아키텍처·비교 도식의 `①`·`②` 번호 배지가 본문 설명과 1:1로 자연스럽게 매핑되며 도식 내 캡션이 쉬운 일상어로 적혀 있는가?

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
