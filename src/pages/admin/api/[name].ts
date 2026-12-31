// 管理画面の読み書き。ログインと登録のほかは、ログイン中でないと使えない
import type { APIRoute } from 'astro';
import { endSession, invite, isSignedIn, login, loginOptions, register, registerOptions } from '../../../lib/auth';
import { clean, db, files, toView, touch } from '../../../lib/db';
import { UserError, bodyImages, categories, checkKind, imageKey, isSlug, randomSlug, today } from '../../../lib/entry.mjs';

// もうJSONになっている文字列
class Raw {
  constructor(readonly text: string) {}
}
const json = (value: unknown, status = 200, headers = {}) =>
  new Response(value instanceof Raw ? value.text : JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers } });

const find = (kind: string, id: string) => db.prepare(`SELECT * FROM entries WHERE kind = ? AND id = ?`).bind(checkKind(kind), id);
async function read(kind: string, id: string) {
  const row = await find(kind, id).first<any>();
  // Aboutは1つだけなので、まだなければ空で始める
  if (!row && kind === 'about') {
    await insert('about', 'about', { tagline: '', tools: [], links: [] });
    return read(kind, id);
  }
  if (!row) throw new UserError('見つかりません。');
  return { kind, id, hash: row.hash, live: !row.view ? 'draft' : row.live_hash === row.hash ? 'live' : 'changed', data: JSON.parse(row.data), body: row.body };
}
const insert = (kind: string, id: string, data: unknown) =>
  db.prepare(`INSERT INTO entries (kind, id, data, body, draft_html, toc, hash) VALUES (?, ?, ?, '', '', '[]', ?)`).bind(kind, id, JSON.stringify(data), crypto.randomUUID()).run();

const get: Record<string, (query: URLSearchParams) => Promise<unknown>> = {
  async state() {
    // 件数が増えても軽いよう、JSONはD1側で組み立てて、そのまま返す
    const row = await db.prepare(`SELECT json_group_array(json_object('kind', kind, 'id', id,
      'live', CASE WHEN view IS NULL THEN 'draft' WHEN live_hash = hash THEN 'live' ELSE 'changed' END,
      'title', COALESCE(data ->> 'title', data ->> 'name', 'About'), 'date', COALESCE(data ->> 'date', ''), 'order', COALESCE(data ->> 'order', 0),
      'tags', json(COALESCE(data -> 'tags', '[]')), 'r18', json(COALESCE(data -> 'r18', 'false')))) AS list FROM entries`).first<{ list: string }>();
    return new Raw(`{"categories":${JSON.stringify(categories)},"entries":${row!.list}}`);
  },
  entry: (query) => read(query.get('kind')!, query.get('id')!),
  async images() {
    const { results } = await db.prepare(`SELECT key, info FROM images ORDER BY rowid DESC`).all<any>();
    return Object.fromEntries(results.map(({ key, info }) => [key, JSON.parse(info)]));
  },
  // バックアップ用。画像の中身は、画面側が1枚ずつ読む
  async export() {
    const { results } = await db.prepare(`SELECT kind, id, data, body, view IS NOT NULL AS live FROM entries`).all<any>();
    return results.map(({ data, ...row }) => ({ ...row, data: JSON.parse(data) }));
  },
};

const post: Record<string, (input: any, request: Request) => Promise<unknown>> = {
  async new({ kind, title, slug, icon }) {
    checkKind(kind);
    if (kind !== 'blog' && !isSlug(slug ?? '')) throw new UserError('URLに使う名前は、半角の英小文字・数字・ハイフンで入力してください。');
    const id = kind === 'characters' ? slug : `${today()}-${kind === 'blog' ? randomSlug() : slug}`;
    let data;
    if (kind === 'characters') {
      const last = await db.prepare(`SELECT MAX(json_extract(data, '$.order')) AS n FROM entries WHERE kind = 'characters'`).first<any>();
      data = { name: title, order: Math.max(0, last?.n ?? 0) + 1, icon };
    } else data = { title, date: today(), tags: [], ...(kind === 'works' && { category: categories[0] }) };
    if (kind === 'about') throw new UserError('種類が正しくありません。');
    const cleaned = clean(kind, data);
    if (await find(kind, id).first()) throw new UserError('同じ名前のものがあります。別の名前にしてください。');
    await insert(kind, id, cleaned);
    return { kind, id };
  },
  // 今までの記事やバックアップを、同じURLのまま入れる（scripts/migrate.mjs が使う）
  async import({ kind, id, data }) {
    checkKind(kind);
    if (kind === 'about' ? id !== 'about' : !isSlug(id)) throw new UserError('URLに使う名前が正しくありません。');
    const cleaned = clean(kind, data);
    if (await find(kind, id).first()) return { created: false };
    await insert(kind, id, cleaned);
    return { created: true };
  },
  async entry({ kind, id, hash, data, body, html, toc, publish }) {
    checkKind(kind);
    const next = clean(kind, data);
    const text = JSON.stringify(next);
    const [newHash, tocText] = [crypto.randomUUID(), JSON.stringify(toc)];
    const view = publish ? JSON.stringify(await toView(kind, next, body, toc)) : null;
    const results = await db.batch([
      // 上書きする前の版を残す
      db.prepare(`INSERT INTO history SELECT kind, id, ?1, data, body FROM entries WHERE kind = ?2 AND id = ?3 AND hash = ?4 AND (data <> ?5 OR body <> ?6)`).bind(Date.now(), kind, id, hash, text, body),
      db.prepare(`DELETE FROM history WHERE kind = ?1 AND id = ?2 AND rowid NOT IN (SELECT rowid FROM history WHERE kind = ?1 AND id = ?2 ORDER BY saved_at DESC LIMIT 30)`).bind(kind, id),
      // 公開済みで中身が同じなら、公開中のままにする
      db.prepare(`UPDATE entries SET live_hash = CASE WHEN ?1 THEN ?2 WHEN live_hash = hash AND data = ?3 AND body = ?4 THEN ?2 ELSE live_hash END,
        view = COALESCE(?5, view), html = CASE WHEN ?1 THEN ?6 ELSE html END,
        data = ?3, body = ?4, draft_html = ?6, toc = ?7, hash = ?2 WHERE kind = ?8 AND id = ?9 AND hash = ?10`)
        .bind(publish ? 1 : 0, newHash, text, body, view, html, tocText, kind, id, hash),
      ...(publish ? [touch()] : []),
    ]);
    if (!results[2].meta.changes) throw new UserError('開いたあとに、別の端末で変更されています。書いた文章をコピーしてから、開き直してください。');
    return read(kind, id);
  },
  async unpublish({ kind, id }) {
    if (checkKind(kind) === 'about') throw new UserError('Aboutは非公開にできません。');
    await db.batch([db.prepare(`UPDATE entries SET view = NULL, html = NULL, live_hash = NULL WHERE kind = ? AND id = ?`).bind(kind, id), touch()]);
    return read(kind, id);
  },
  // 記事か作品を、編集前の版と、ほかで使っていない画像ごと消す。元に戻せない
  async delete({ kind, id, hash }) {
    if (!['blog', 'works'].includes(kind)) throw new UserError('削除できるのは、ブログと作品だけです。');
    const row = await find(kind, id).first<any>();
    if (!row) throw new UserError('見つかりません。すでに削除されています。');
    if (row.hash !== hash) throw new UserError('開いたあとに、別の端末で変更されています。開き直して、内容を確かめてください。');
    const { results: old } = await db.prepare(`SELECT data, body FROM history WHERE kind = ? AND id = ?`).bind(kind, id).all<any>();
    const paths = [row, ...old].flatMap(({ data, body }) => [JSON.parse(data).cover, ...bodyImages(body)]);
    const keys = [...new Set(paths.map((path) => imageKey(kind, path)).filter(Boolean))] as string[];
    const unused: { key: string; info: string }[] = [];
    // 1回に渡せる値は100個まで
    for (let i = 0; i < keys.length; i += 90) {
      const part = keys.slice(i, i + 90);
      const { results } = await db
        .prepare(`SELECT key, info FROM images WHERE key IN (${part.map(() => '?')}) AND NOT EXISTS (
          SELECT 1 FROM entries WHERE NOT (kind = ? AND id = ?)
          AND instr(data || body || COALESCE(view, '') || COALESCE(html, ''), substr(key, instr(key, '/') + 1)))`)
        .bind(...part, kind, id)
        .all<any>();
      unused.push(...results);
    }
    const [deleted] = await db.batch([
      db.prepare(`DELETE FROM entries WHERE kind = ? AND id = ? AND hash = ?`).bind(kind, id, hash),
      db.prepare(`DELETE FROM history WHERE kind = ?1 AND id = ?2 AND NOT EXISTS (SELECT 1 FROM entries WHERE kind = ?1 AND id = ?2)`).bind(kind, id),
      db.prepare(`DELETE FROM pages WHERE path = ?`).bind(`/${kind}/${id}/`),
      touch(),
    ]);
    if (!deleted.meta.changes) throw new UserError('開いたあとに、別の端末で変更されています。開き直して、内容を確かめてください。');
    // 画像は記事が消えたあとに消す。消せなかった画像があっても、記事の削除は取り消さずに知らせる
    const done = await Promise.allSettled(
      unused.map(({ key, info }) => {
        const { small, card } = JSON.parse(info);
        return Promise.all([key, small?.slice(8), card?.path.slice(8)].filter(Boolean).map((name) => files.delete(name)));
      }),
    );
    const gone = unused.filter((_, i) => done[i].status === 'fulfilled').map(({ key }) => key);
    for (let i = 0; i < gone.length; i += 90) {
      const part = gone.slice(i, i + 90);
      await db.prepare(`DELETE FROM images WHERE key IN (${part.map(() => '?')})`).bind(...part).run();
    }
    return { images: gone, failed: unused.length - gone.length };
  },
  async 'image-info'({ key, info }) {
    const { width, height, small, card } = info;
    const src = (name: string) => `/images/${name}`;
    const value = { src: src(key), width, height, ...(small && { small: src(small) }), ...(card && { card: { path: src(card.key), width: card.width, height: card.height } }) };
    await db.prepare(`INSERT INTO images VALUES (?, ?)`).bind(key, JSON.stringify(value)).run();
    return value;
  },
};

export const ALL: APIRoute = async ({ request, params, url }) => {
  const name = params.name!;
  try {
    // ほかのWebページから操作されないよう、この画面から送られたものだけを受け付ける
    if (request.headers.get('X-Editor') !== '1' || (request.method !== 'GET' && request.headers.get('Origin') !== url.origin)) {
      return json({ error: 'この画面からだけ操作できます。' }, 403);
    }
    if (request.method === 'POST') {
      if (name === 'login-options') return json(await loginOptions(request));
      if (name === 'login') return json({ ok: true }, 200, { 'Set-Cookie': await login(request, await request.json()) });
      if (name === 'register-options') return json(await registerOptions(request, await request.json()));
      if (name === 'register') return json({ ok: true }, 200, { 'Set-Cookie': await register(request, await request.json()) });
    }
    if (!(await isSignedIn(request).catch(() => false))) return json({ error: 'ログインしてください。' }, 401);
    if (request.method === 'POST' && name === 'logout') return json({ ok: true }, 200, { 'Set-Cookie': await endSession(request) });
    if (request.method === 'POST' && name === 'invite') return json(await invite());
    if (request.method === 'PUT' && name === 'image') {
      const key = url.searchParams.get('key') ?? '';
      const size = Number(request.headers.get('Content-Length'));
      if (!/^(blog|works|characters|about)\/[a-z0-9-]+(\.small|\.card)?\.(avif|gif|jpg|jpeg|png|svg|webp)$/.test(key)) throw new UserError('使える画像は avif・gif・jpg・png・svg・webp です。');
      if (!size || size > 20 * 1024 * 1024) throw new UserError('画像が大きすぎるか、空です（20MBまで）。');
      if (await db.prepare(`SELECT 1 FROM images WHERE key = ?`).bind(key).first()) throw new UserError('同じ名前の画像があります。');
      // 読み込まずに流すので、処理時間をほとんど使わない
      await files.put(key, request.body!);
      return json({ ok: true });
    }
    if (request.method === 'GET' && Object.hasOwn(get, name)) return json(await get[name](url.searchParams));
    if (request.method === 'POST' && Object.hasOwn(post, name)) return json(await post[name](await request.json(), request));
    return json({ error: '見つかりません。' }, 404);
  } catch (error) {
    if (!(error instanceof UserError)) console.error(error);
    return json({ error: error instanceof UserError ? error.message : '処理に失敗しました。少し待ってから、もう一度試してください。' }, error instanceof UserError ? 400 : 500);
  }
};
