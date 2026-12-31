// @ts-check
import cloudflare from '@astrojs/cloudflare';
import { defineConfig } from 'astro/config';

export default defineConfig({
  site: 'https://site.zheneha.workers.dev',
  trailingSlash: 'always',
  output: 'server',
  session: false,
  adapter: cloudflare({ imageService: 'passthrough' }),
  // 作り直したHTMLを使い始める目印。デプロイのたびに変わる
  vite: { define: { __BUILD__: JSON.stringify(Date.now().toString(36)) } },
});
