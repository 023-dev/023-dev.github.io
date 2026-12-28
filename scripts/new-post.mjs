#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

const [, , category, slug, ...titleParts] = process.argv;

if (!category || !slug) {
	console.error("사용법: npm run new-post -- <category> <slug> [title]");
	console.error('예시:   npm run new-post -- bookjeok redis-cache-tuning "Redis 캐시 튜닝기"');
	process.exit(1);
}

if (!/^[a-z0-9-]+$/i.test(category) || !/^[a-z0-9-]+$/i.test(slug)) {
	console.error("오류: category와 slug는 영문, 숫자, 하이픈(-)만 사용할 수 있습니다.");
	process.exit(1);
}

const title = titleParts.join(" ").trim() || slug;
const postDir = path.join(process.cwd(), "src", "content", "blog", category, slug);
const postFile = path.join(postDir, "index.md");

if (fs.existsSync(postFile)) {
	console.error(`오류: 이미 존재하는 글입니다 (${path.relative(process.cwd(), postFile)})`);
	process.exit(1);
}

const now = new Date();
const pad = (n) => String(n).padStart(2, "0");
const formattedDate = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:00`;

const template = `---
visible: false
title: "${title.replace(/"/g, '\\"')}"
date: ${formattedDate}
tags:
  - ${category}
---

## 1. 문제 상황

<!-- 어떤 환경(CPU, 메모리, 버전, 데이터 규모)에서 어떤 문제가 발생했는지 수치와 함께 적는다. -->

---

## 2. 원인 분석과 가설

### [ 1) 첫 번째 가설 ]

---

## 3. 해결 과정

### [ 1) 변경 내용 ]

---

## 4. 측정 결과와 트레이드오프

| 지표 | 적용 전 | 적용 후 | 변화 |
| --- | ---: | ---: | ---: |
| 예시 지표 | - | - | - |

### [ 한계와 트레이드오프 ]

- 

---

## 5. 마무리

`;

fs.mkdirSync(postDir, { recursive: true });
fs.writeFileSync(postFile, template, "utf8");
console.log(`초안 생성 완료: ${path.relative(process.cwd(), postFile)}`);
