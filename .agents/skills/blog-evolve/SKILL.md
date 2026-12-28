---
name: blog-evolve
description: Use when capturing user corrections, preferences, or recurring feedback to evolve AGENTS.md and blog skills with user approval.
---

# 블로그 자기진화 스킬

사용자의 지적, 교정, 선호도를 시스템의 규칙과 스킬에 영구 반영해 블로그 하네스를 발전시킬 때 사용한다.

## 언제 작동하는가

- 사용자가 문체, 구조, 디자인, 코드, 검증 방식 등을 지적했을 때
- 사용자가 "다음부터는 이렇게 해줘", "이거 규칙에 넣어줘"라고 요청했을 때
- 같은 종류의 수정이 반복되었을 때

## 반영 위치 판단

| 피드백 성격 | 반영 대상 파일 |
| --- | --- |
| 블로그 전체에 항상 적용할 핵심 원칙·금지 사항 | `AGENTS.md` |
| 글쓰기 톤, 구성, 제목, 이미지, 코드블록 규칙 | `.agents/skills/blog-write/references/lessons.md` |
| 글 검토 기준, 체크리스트, 지적 우선순위 | `.agents/skills/blog-review/references/lessons.md` |
| Astro 코드, CSS/테마, 레이아웃, 컴포넌트 규칙 | `.agents/skills/blog-dev/references/lessons.md` |
| SEO 감사 및 메타데이터 기준 | `.agents/skills/seo/references/astro-site.md` |

## 실행 절차 (제안 후 승인)

1. **일반화**: 일회성 수정이 아니라 다음 작업에도 재사용할 수 있는 1~2줄 규칙으로 요약한다.
2. **중복·충돌 확인**: 대상 파일을 읽어 기존 규칙과 겹치거나 모순되지 않는지 확인한다.
3. **제안**: 사용자에게 아래 형식으로 승인을 요청한다.
   - 대상 파일 경로
   - 추가/수정할 규칙 초안
   - 기존 규칙과 대체·통합할 항목이 있으면 함께 표시
4. **반영**: 사용자가 승인한 뒤에만 파일을 수정한다.
5. **정리(Pruning)**: `lessons.md` 항목이 15개를 넘거나 유사 항목이 3개 이상 쌓이면, 핵심 원칙으로 통합하거나 해당 `SKILL.md` 본문으로 승격할 것을 제안한다.
