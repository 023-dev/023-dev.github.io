import satori from 'satori';
import { html } from 'satori-html';
import { Resvg } from '@resvg/resvg-js';
import fs from 'fs/promises';
import path from 'path';

export async function GET() {
    const fontData = await fs.readFile(path.join(process.cwd(), 'public/fonts/Pretendard-Bold.otf'));

    const markup = html`
    <div style="display: flex; flex-direction: column; height: 100%; width: 100%; background-color: #121212; color: white; padding: 80px; justify-content: space-between; font-family: 'Pretendard', sans-serif;">
      <div style="display: flex; flex-direction: column;">
        <div style="font-size: 30px; color: #a1a1aa; margin-bottom: 24px; text-transform: uppercase; letter-spacing: 3px;">
          TECH BLOG
        </div>
        <div style="font-size: 84px; font-weight: bold; line-height: 1.1; display: flex; margin-bottom: 28px;">
          023 DEV
        </div>
        <div style="font-size: 36px; color: #d4d4d8; line-height: 1.4; display: flex;">
          Java, Spring, 백엔드 아키텍처와 안정적인 소프트웨어를 만드는 기술 기록
        </div>
      </div>

      <div style="display: flex; justify-content: space-between; align-items: center;">
        <div style="display: flex; gap: 16px;">
          <div style="padding: 10px 24px; background-color: #27272a; border-radius: 100px; font-size: 26px; color: #e4e4e7;">#Java</div>
          <div style="padding: 10px 24px; background-color: #27272a; border-radius: 100px; font-size: 26px; color: #e4e4e7;">#Spring</div>
          <div style="padding: 10px 24px; background-color: #27272a; border-radius: 100px; font-size: 26px; color: #e4e4e7;">#Backend</div>
        </div>
        <div style="font-size: 30px; color: #71717a;">
          023-dev.github.io
        </div>
      </div>
    </div>
  `;

    const svg = await satori(markup as any, {
        width: 1200,
        height: 630,
        fonts: [
            {
                name: 'Pretendard',
                data: fontData,
                weight: 700,
                style: 'normal',
            },
        ],
    });

    const resvg = new Resvg(svg);
    const pngBuffer = resvg.render().asPng();

    return new Response(pngBuffer as any, {
        headers: {
            'Content-Type': 'image/png',
        },
    });
}
