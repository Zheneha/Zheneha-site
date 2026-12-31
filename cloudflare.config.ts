import { bindings, defineConfig } from 'cf/config';

// 公開先の Worker と、文章（D1）・画像（KV）の置き場
export default defineConfig({
  worker: {
    name: 'site',
    compatibilityDate: '2026-12-01',
    env: {
      DB: bindings.d1(),
      IMAGES_KV: bindings.kv(),
      SETUP_CODE: bindings.secret(),
      ADMIN_KEY: bindings.secret(),
    },
  },
});
