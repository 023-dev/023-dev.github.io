// @ts-check
import { defineConfig } from 'astro/config';

import tailwindcss from '@tailwindcss/vite';

import sitemap from '@astrojs/sitemap';

import node from '@astrojs/node';

import mdx from '@astrojs/mdx';

import react from '@astrojs/react';

import remarkCjkFriendly from 'remark-cjk-friendly';

import { oldPostRedirects } from './src/data/oldPostRedirects.mjs';

// 개발 서버에서만 여는 통계 대시보드. 빌드 결과물에는 포함하지 않는다.
/** @type {import('astro').AstroIntegration} */
const localStats = {
  name: 'local-stats',
  hooks: {
    'astro:config:setup': ({ command, injectRoute }) => {
      if (command === 'dev') {
        injectRoute({ pattern: '/stats', entrypoint: './src/dev/stats.astro' });
      }
    },
  },
};

// https://astro.build/config
export default defineConfig({
  site: 'https://023-dev.github.io',

  redirects: oldPostRedirects,

  markdown: {
    remarkPlugins: [remarkCjkFriendly],
  },

  vite: {
    plugins: [tailwindcss()]
  },

  integrations: [
    sitemap({
      filter: (page) => !page.includes('/api/'),
    }),
    mdx(),
    react(),
    localStats,
  ],


});