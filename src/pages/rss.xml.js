import rss from '@astrojs/rss';
import { getCollection } from 'astro:content';
import { getPostExcerpt } from '../utils/postExcerpt';

export async function GET(context) {
    const posts = (await getCollection('blog'))
        .filter((post) => post.data.visible !== false)
        .sort((a, b) => b.data.date.valueOf() - a.data.date.valueOf());

    return rss({
        title: '023 DEV · Tech Blog',
        description: 'Java, Spring, 백엔드 아키텍처와 안정적인 소프트웨어를 만드는 기술 기록 — 023 DEV.',
        site: context.site,
        customData: '<language>ko-kr</language>',
        items: posts.map((post) => ({
            title: post.data.title,
            description: post.data.description ?? getPostExcerpt(post.body, 200),
            link: `/blog/${post.slug}/`,
            pubDate: post.data.date,
            categories: post.data.tags ?? [],
        })),
    });
}
