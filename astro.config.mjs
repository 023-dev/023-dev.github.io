// @ts-check
import { defineConfig } from 'astro/config';

import tailwindcss from '@tailwindcss/vite';

import sitemap from '@astrojs/sitemap';

import node from '@astrojs/node';

import mdx from '@astrojs/mdx';

import react from '@astrojs/react';

import remarkCjkFriendly from 'remark-cjk-friendly';

// https://astro.build/config
export default defineConfig({
  site: 'https://023-dev.github.io',

  markdown: {
    remarkPlugins: [remarkCjkFriendly],
  },

  vite: {
    plugins: [tailwindcss()]
  },

  integrations: [
    sitemap({
      filter: (page) => !page.endsWith('/blog/') && !page.includes('/api/'),
    }),
    mdx(),
    react(),
  ],


});