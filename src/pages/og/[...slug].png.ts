import { getCollection } from 'astro:content';
import satori from 'satori';
import { html } from 'satori-html';
import { Resvg } from '@resvg/resvg-js';
import fs from 'fs/promises';
import path from 'path';
import { books } from '../../data/books';

let fontDataPromise: Promise<Buffer> | undefined;

function getFontData() {
    if (!fontDataPromise) {
        fontDataPromise = fs.readFile(path.join(process.cwd(), 'public/fonts/Pretendard-Bold.otf'));
    }
    return fontDataPromise;
}

// 책을 읽고 쓴 글에는 그 책의 표지를 함께 그린다. 표지 파일 이름은 책의 slug와 같다.
async function getBookCover(series?: string) {
    const book = books.find((item) => item.series === series);
    if (!book) return undefined;
    const file = await fs.readFile(path.join(process.cwd(), `src/assets/books/${book.slug}.jpg`));
    const height = 400;
    return {
        src: `data:image/jpeg;base64,${file.toString('base64')}`,
        width: Math.round((height * book.cover.width) / book.cover.height),
        height,
    };
}

export async function GET({ params, props }: { params: any; props: any }) {
    const { title, date, tags, series } = props;

    const fontData = await getFontData();
    const cover = await getBookCover(series);

    // 안쪽 조각은 문자열로 넣는다. html`...` 결과를 넣으면 [object Object]로 찍힌다.
    const markup = html(`
    <div style="display: flex; flex-direction: column; height: 100%; width: 100%; background-color: #121212; color: white; padding: 80px; justify-content: space-between; font-family: 'Pretendard', sans-serif;">
      <div style="display: flex; flex-direction: column; width: ${cover ? 1040 - cover.width - 60 : 1040}px;">
        <div style="font-size: 32px; color: #a1a1aa; margin-bottom: 20px; text-transform: uppercase; letter-spacing: 2px;">
            ${date ? new Date(date).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }) : ''}
        </div>
        <div style="font-size: 72px; font-weight: bold; line-height: 1.1; display: flex; word-break: keep-all;">
            ${title}
        </div>
      </div>

      <div style="display: flex; gap: 20px;">
        ${tags && tags.slice(0, 3).map((tag: string) => `<div style="padding: 10px 24px; background-color: #333; border-radius: 100px; font-size: 28px; color: #e4e4e7;">#${tag}</div>`).join('')}
      </div>
      
      <div style="position: absolute; bottom: 80px; right: 80px; font-size: 32px; color: #71717a;">
          023-dev.github.io
      </div>
      ${cover ? `<img src="${cover.src}" style="width: ${cover.width}px; height: ${cover.height}px; position: absolute; top: 80px; right: 80px; border-radius: 4px;" />` : ''}
    </div>
  `);

    const svg = await satori(markup as any, {
        width: 1200,
        height: 630,
        fonts: [
            {
                name: 'Pretendard',
                data: fontData,
                weight: 700,
                style: 'normal',
            }
        ],
    });

    const resvg = new Resvg(svg);
    const pngData = resvg.render();
    const pngBuffer = pngData.asPng();

    return new Response(pngBuffer as any, {
        headers: {
            'Content-Type': 'image/png',
        },
    });
}

export async function getStaticPaths() {
    const posts = (await getCollection('blog')).filter((post) => post.data.visible !== false);
    return posts.map((post) => ({
        params: { slug: post.slug },
        props: post.data,
    }));
}
