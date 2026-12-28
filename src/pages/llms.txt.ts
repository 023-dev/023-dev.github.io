import type { APIRoute } from 'astro';
import { getCollection } from 'astro:content';
import { getPostExcerpt } from '../utils/postExcerpt';

export const GET: APIRoute = async ({ site }) => {
	const siteBase = site ?? new URL('https://023-dev.github.io');
	const posts = (await getCollection('blog'))
		.filter((post) => post.data.visible !== false)
		.sort((a, b) => b.data.date.valueOf() - a.data.date.valueOf());

	const allTags = [...new Set(posts.flatMap((post) => post.data.tags ?? []))].sort();

	const lines: string[] = [
		'# 023 DEV · Tech Blog',
		'',
		'> Java, Spring, 백엔드 아키텍처와 안정적인 소프트웨어를 만드는 기술 기록을 정리하는 한국어 기술 블로그입니다.',
		'',
		`- Site: ${siteBase.toString()}`,
		'- Author: 023 DEV (https://github.com/023-dev)',
		`- RSS: ${new URL('/rss.xml', siteBase).toString()}`,
		`- Sitemap: ${new URL('/sitemap-index.xml', siteBase).toString()}`,
		'',
		'## Topics',
		'',
		...allTags.map((tag) => `- [${tag}](${new URL(`/tags/${tag.toLowerCase()}/`, siteBase).toString()})`),
		'',
		`## Published Posts (${posts.length})`,
		'',
		...posts.map((post) => {
			const url = new URL(`/blog/${post.slug}/`, siteBase).toString();
			const date = post.data.date.toISOString().slice(0, 10);
			const summary = post.data.description ?? getPostExcerpt(post.body, 155);
			const tagSuffix = post.data.tags?.length ? ` [${post.data.tags.join(', ')}]` : '';
			return `- [${post.data.title}](${url}) (${date})${tagSuffix}: ${summary}`;
		}),
		'',
	];

	return new Response(lines.join('\n'), {
		headers: {
			'Content-Type': 'text/plain; charset=utf-8',
		},
	});
};
