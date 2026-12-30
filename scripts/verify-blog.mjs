#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const BLOG_DIR = path.join(ROOT, "src", "content", "blog");
const PUBLIC_DIR = path.join(ROOT, "public");
const DIST_DIR = path.join(ROOT, "dist");
const checkDist = process.argv.includes("--check-dist");

const errors = [];
const warnings = [];
const hiddenSlugs = [];
const slugVisibility = new Map();
const titles = new Map();

function walk(dir) {
	const results = [];
	if (!fs.existsSync(dir)) return results;
	for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
		const fullPath = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			results.push(...walk(fullPath));
		} else if (entry.isFile() && /\.(md|mdx)$/i.test(entry.name)) {
			results.push(fullPath);
		}
	}
	return results;
}

function parseFrontmatter(raw) {
	const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
	if (!match) return { data: null, body: raw };
	const fmBlock = match[1];
	const body = raw.slice(match[0].length);
	const data = {};

	for (const line of fmBlock.split(/\r?\n/)) {
		const kv = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
		if (!kv) continue;
		const key = kv[1].trim();
		let value = kv[2].trim();
		if (
			(value.startsWith('"') && value.endsWith('"')) ||
			(value.startsWith("'") && value.endsWith("'"))
		) {
			value = value.slice(1, -1);
		}
		data[key] = value;
	}
	return { data, body };
}

function stripCodeBlocks(markdown) {
	return markdown.replace(/```[\s\S]*?```/g, "");
}

function toSlug(filePath) {
	const rel = path.relative(BLOG_DIR, filePath).split(path.sep).join("/");
	return rel.replace(/\/index\.(md|mdx)$/i, "").replace(/\.(md|mdx)$/i, "");
}

const postFiles = walk(BLOG_DIR);
const parsedPosts = [];

for (const filePath of postFiles) {
	const relPath = path.relative(ROOT, filePath);
	const raw = fs.readFileSync(filePath, "utf8");
	const { data, body } = parseFrontmatter(raw);
	const slug = toSlug(filePath);
	const isVisible = data ? data.visible !== "false" : false;

	slugVisibility.set(slug.toLowerCase(), isVisible);
	parsedPosts.push({ filePath, relPath, data, body, slug, isVisible });
}

for (const { filePath, relPath, data, body, slug, isVisible } of parsedPosts) {
	if (!data) {
		errors.push(`${relPath}: frontmatter가 없습니다.`);
		continue;
	}

	if (!isVisible) {
		hiddenSlugs.push({ slug, relPath });
	}

	if (!data.title) {
		errors.push(`${relPath}: 필수 필드 'title'이 비어 있습니다.`);
	} else if (isVisible) {
		if (titles.has(data.title)) {
			warnings.push(`${relPath}: 중복된 title ("${data.title}", 기존: ${titles.get(data.title)})`);
		} else {
			titles.set(data.title, relPath);
		}
	}

	if (!data.date) {
		errors.push(`${relPath}: 필수 필드 'date'가 비어 있습니다.`);
	} else if (Number.isNaN(Date.parse(data.date))) {
		errors.push(`${relPath}: 유효하지 않은 date 값 ("${data.date}")`);
	}

	const postDir = path.dirname(filePath);
	if (data.heroImage && !/^https?:\/\//i.test(data.heroImage)) {
		const target = data.heroImage.startsWith("/")
			? path.join(PUBLIC_DIR, data.heroImage)
			: path.resolve(postDir, data.heroImage);
		if (!fs.existsSync(target)) {
			errors.push(`${relPath}: heroImage 파일이 없습니다 (${data.heroImage})`);
		}
	}

	const cleanBody = stripCodeBlocks(body);
	if (isVisible && cleanBody.trim().length < 50) {
		warnings.push(`${relPath}: 공개 글 본문이 지나치게 짧습니다.`);
	}

	if (/\.md$/i.test(filePath)) {
		const figureBlocks = cleanBody.match(/<figure\b[\s\S]*?<\/figure>/gi) ?? [];
		for (const [idx, block] of figureBlocks.entries()) {
			if (/\r?\n[ \t]*\r?\n/.test(block)) {
				errors.push(
					`${relPath}: <figure> #${idx + 1} 내부에 빈 줄이 있습니다 (.md에서는 CommonMark HTML 블록이 끊겨 SVG가 깨집니다).`
				);
			}
			if (/\r?\n {4,}\S/.test(block)) {
				errors.push(
					`${relPath}: <figure> #${idx + 1} 내부에 4칸 이상 들여쓰기가 있습니다 (.md 코드블록 오인을 막기 위해 3칸 이하로 작성하세요).`
				);
			}
		}
	}

	const imageRegex = /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
	for (const match of cleanBody.matchAll(imageRegex)) {
		const alt = match[1].trim();
		const src = match[2].trim();
		if (/^(https?:\/\/|data:)/i.test(src)) continue;

		const decodedSrc = decodeURIComponent(src.split(/[?#]/)[0]);
		const target = decodedSrc.startsWith("/")
			? path.join(PUBLIC_DIR, decodedSrc)
			: path.resolve(postDir, decodedSrc);
		if (!fs.existsSync(target)) {
			errors.push(`${relPath}: 본문 이미지 파일이 없습니다 (${src})`);
		}
		if (isVisible && !alt) {
			warnings.push(`${relPath}: 이미지 alt 텍스트가 비어 있습니다 (${src})`);
		}
	}

	const bodyWithoutInlineCode = cleanBody.replace(/`[^`]*`/g, "");
	const linkRegex = /(?<!!)\[[^\]]+\]\((<[^>]+>|[^)\s]+)(?:\s+"[^"]*")?\)/g;
	for (const match of bodyWithoutInlineCode.matchAll(linkRegex)) {
		const href = match[1].trim().replace(/^<|>$/g, "");
		if (/^(https?:\/\/|mailto:|tel:|#)/i.test(href)) continue;

		const cleanHref = decodeURIComponent(href.split(/[?#]/)[0]);
		if (!cleanHref) continue;

		if (cleanHref.startsWith("/blog/")) {
			const targetSlug = cleanHref.replace(/^\/blog\/|\/$/g, "").toLowerCase();
			if (!targetSlug) continue;
			if (!slugVisibility.has(targetSlug)) {
				errors.push(`${relPath}: 깨진 내부 블로그 링크 (${href})`);
			} else if (isVisible && slugVisibility.get(targetSlug) === false) {
				warnings.push(`${relPath}: 공개 글이 비공개 글을 링크합니다 (${href})`);
			}
		} else if (!cleanHref.startsWith("/")) {
			const target = path.resolve(postDir, cleanHref);
			if (!fs.existsSync(target)) {
				errors.push(`${relPath}: 깨진 상대 경로 링크 (${href})`);
			}
		}
	}
}

if (checkDist) {
	if (!fs.existsSync(DIST_DIR)) {
		errors.push("dist/ 디렉터리가 없습니다. 먼저 'npm run build'를 실행하세요.");
	} else {
		const rssPath = path.join(DIST_DIR, "rss.xml");
		const rssContent = fs.existsSync(rssPath) ? fs.readFileSync(rssPath, "utf8") : "";
		const llmsPath = path.join(DIST_DIR, "llms.txt");
		const llmsContent = fs.existsSync(llmsPath) ? fs.readFileSync(llmsPath, "utf8") : "";
		const sitemapFiles = fs
			.readdirSync(DIST_DIR)
			.filter((name) => /^sitemap.*\.xml$/i.test(name))
			.map((name) => fs.readFileSync(path.join(DIST_DIR, name), "utf8"))
			.join("\n");

		for (const { slug, relPath } of hiddenSlugs) {
			const builtHtml = path.join(DIST_DIR, "blog", ...slug.split("/"), "index.html");
			if (fs.existsSync(builtHtml)) {
				errors.push(`dist 노출 위반: visible: false 글이 빌드되었습니다 (${relPath} -> dist/blog/${slug}/index.html)`);
			}
			const builtOg = path.join(DIST_DIR, "og", `${slug}.png`);
			if (fs.existsSync(builtOg)) {
				errors.push(`OG 노출 위반: visible: false 글의 OG 이미지가 빌드되었습니다 (${relPath} -> dist/og/${slug}.png)`);
			}
			if (rssContent && rssContent.includes(`/blog/${slug}/`)) {
				errors.push(`RSS 노출 위반: visible: false 글이 rss.xml에 포함되었습니다 (${relPath})`);
			}
			if (llmsContent && llmsContent.includes(`/blog/${slug}/`)) {
				errors.push(`llms.txt 노출 위반: visible: false 글이 llms.txt에 포함되었습니다 (${relPath})`);
			}
			if (sitemapFiles && sitemapFiles.includes(`/blog/${slug}/`)) {
				errors.push(`sitemap 노출 위반: visible: false 글이 sitemap에 포함되었습니다 (${relPath})`);
			}
		}

		for (const { slug, relPath, body, isVisible } of parsedPosts) {
			if (!isVisible) continue;
			const cleanBody = stripCodeBlocks(body);
			const expectedBvSvgs = (cleanBody.match(/<svg\s+class="bv-svg"/g) ?? []).length;
			if (expectedBvSvgs === 0) continue;
			const builtHtmlPath = path.join(DIST_DIR, "blog", ...slug.split("/"), "index.html");
			if (!fs.existsSync(builtHtmlPath)) {
				errors.push(`dist 누락: 공개 글 HTML이 없습니다 (${builtHtmlPath})`);
				continue;
			}
			const builtHtml = fs.readFileSync(builtHtmlPath, "utf8");
			const htmlWithoutIslands = builtHtml.replace(/<astro-island\b[\s\S]*?<\/astro-island>/g, "");
			const actualBvSvgs = (htmlWithoutIslands.match(/<svg[^>]*\bclass="bv-svg"/g) ?? []).length;
			if (actualBvSvgs !== expectedBvSvgs) {
				errors.push(
					`${relPath}: 빌드된 .bv-svg 개수가 일치하지 않습니다 (예상 ${expectedBvSvgs}개, 실제 ${actualBvSvgs}개).`
				);
			}
			if (
				/<svg\s+class="bv-svg"[\s\S]*?<\/svg>\s*<pre\s+class="astro-code"[^>]*><code>[\s\S]*?(?:&#x3C;|&lt;)(?:rect|circle|line|path|text)\b/.test(
					builtHtml
				)
			) {
				errors.push(`${relPath}: dist HTML에서 SVG 태그가 코드블록(<pre>)으로 깨져 출력되었습니다.`);
			}
		}

		for (const { slug, relPath, isVisible } of parsedPosts) {
			if (!isVisible) continue;
			const builtHtmlPath = path.join(DIST_DIR, "blog", ...slug.split("/"), "index.html");
			if (!fs.existsSync(builtHtmlPath)) continue;
			const builtHtml = fs.readFileSync(builtHtmlPath, "utf8");
			const proseMatch = builtHtml.match(/<div class="prose[\s\S]*?<\/article>/);
			if (!proseMatch) continue;
			const proseNoCode = proseMatch[0]
				.replace(/<pre[\s\S]*?<\/pre>/g, "")
				.replace(/<code[\s\S]*?<\/code>/g, "")
				.replace(/<script[\s\S]*?<\/script>/g, "")
				.replace(/<style[\s\S]*?<\/style>/g, "");
			const unparsedBold = proseNoCode.match(/\*\*[^*<\r\n]{1,100}\*\*/g);
			if (unparsedBold) {
				errors.push(
					`${relPath}: dist HTML 본문에 렌더링되지 않은 **볼드** 문법이 남아 있습니다 (${unparsedBold.slice(0, 3).join(", ")}).`
				);
			}
		}
	}
}

console.log(`검사 완료: 글 ${postFiles.length}개 (비공개 ${hiddenSlugs.length}개)`);
if (warnings.length > 0) {
	console.log(`\n[경고 ${warnings.length}건]`);
	for (const w of warnings) console.log(`- ${w}`);
}
if (errors.length > 0) {
	console.error(`\n[오류 ${errors.length}건]`);
	for (const e of errors) console.error(`- ${e}`);
	process.exit(1);
}
console.log("오류 없음.");
