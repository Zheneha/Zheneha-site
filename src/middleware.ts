// 公開ページは、作ったHTMLをD1に置いて使い回す。公開や設定の変更があったときだけ作り直す
import { defineMiddleware } from 'astro:middleware';
import { entryHeader, hasEntry, isEntry, isSignedIn } from './lib/auth';
import { db, files } from './lib/db';

const imageTypes: Record<string, string> = { avif: 'image/avif', gif: 'image/gif', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', svg: 'image/svg+xml', webp: 'image/webp' };
const htmlHeaders = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=0, must-revalidate', 'X-Content-Type-Options': 'nosniff' };

async function image(key: string) {
  const type = imageTypes[key.split('.').pop()!.toLowerCase()];
  const body = type && (await files.get(key, 'stream'));
  if (!body) return new Response('Not found', { status: 404 });
  return new Response(body, {
    headers: {
      'Content-Type': type,
      // 同じ名前を使い回さないので、ずっと使い回してよい
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
      // SVGを直接開いても、中のスクリプトを動かさない
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    },
  });
}

export const onRequest = defineMiddleware(async (context, next) => {
  if (context.isPrerendered) return next();
  const { request, url } = context;
  const path = url.pathname;
  const preview = path.match(/^\/preview\/(\w+)\/([\w-]+)\/$/);
  // 文字を変えて書いたURL（/%61dmin/ など）でも通り抜けないよう、行き先のページでも判定する
  if (path.startsWith('/admin/') || context.routePattern.startsWith('/admin') || preview) {
    if (await isEntry(path)) {
      return new Response(null, { status: 302, headers: { Location: '/admin/', 'Set-Cookie': await entryHeader(), 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
    }
    const known = await hasEntry(request);
    if (!known && !(await isSignedIn(request).catch(() => false))) return next('/404');
    if (!preview) {
      const response = await next();
      const headers = new Headers(response.headers);
      headers.set('Cache-Control', 'no-store');
      // ログイン中の端末にも印を付け、ログインの期限が切れても入口を開けるようにする
      if (!known) headers.append('Set-Cookie', await entryHeader());
      return new Response(response.body, { status: response.status, headers });
    }
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405 });
  if (path.startsWith('/images/')) return image(decodeURIComponent(path.slice(8)));

  // /preview/blog/<id>/ は、ログイン中だけ見られる公開前の表示。?list を付けると一覧
  if (preview) {
    if (!(await isSignedIn(request))) return new Response('ログインしてください。', { status: 403, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    const [, kind, id] = preview;
    context.locals.preview = { kind, id };
    const home = url.searchParams.has('home');
    const target = kind === 'about' ? (home ? '/' : '/about/') : url.searchParams.has('list') ? `/${kind}/` : `/${kind}/${id}/`;
    const response = await next(target);
    const headers = new Headers(response.headers);
    headers.set('Cache-Control', 'no-store');
    return new Response(response.body, { status: response.status, headers });
  }

  const saved = await db
    .prepare(`SELECT value AS revision, (SELECT html FROM pages WHERE path = ?1 AND version = ?2 || value) AS html FROM meta WHERE key = 'revision'`)
    .bind(path, `${__BUILD__}:`)
    .first<{ revision: number; html: string | null }>();
  if (saved?.html) return new Response(saved.html, { headers: htmlHeaders });
  const response = await next();
  if (response.status !== 200 || !saved || !response.headers.get('Content-Type')?.startsWith('text/html')) return response;
  const html = await response.text();
  // 作っている間に公開されたときは、読み始めた時点の番号で保存するので、次は作り直される
  await db.prepare(`INSERT OR REPLACE INTO pages VALUES (?, ?, ?)`).bind(path, `${__BUILD__}:${saved.revision}`, html).run();
  return new Response(html, { headers: htmlHeaders });
});
