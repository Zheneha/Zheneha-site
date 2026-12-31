// D1（文章）と KV（画像）の読み書き
import { env } from 'cloudflare:workers';
import { clean, firstImage, imageKey, isBackground } from './entry.mjs';
import { getExcerpt } from './excerpt';

export const db = (env as any).DB as D1Database;
export const files = (env as any).IMAGES_KV as KVNamespace;

// data・body・draft_html は編集中の内容、view・html は公開中の内容。公開するまで、サイトには出ない
const tables = [
  `CREATE TABLE IF NOT EXISTS entries (kind TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, body TEXT NOT NULL, draft_html TEXT NOT NULL, toc TEXT NOT NULL, hash TEXT NOT NULL, view TEXT, html TEXT, live_hash TEXT, PRIMARY KEY (kind, id))`,
  `CREATE TABLE IF NOT EXISTS history (kind TEXT NOT NULL, id TEXT NOT NULL, saved_at INTEGER NOT NULL, data TEXT NOT NULL, body TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS images (key TEXT PRIMARY KEY, info TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS pages (path TEXT PRIMARY KEY, version TEXT NOT NULL, html TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value INTEGER NOT NULL)`,
  `INSERT OR IGNORE INTO meta VALUES ('revision', 1)`,
  `CREATE TABLE IF NOT EXISTS credentials (id TEXT PRIMARY KEY, public_key TEXT NOT NULL, alg INTEGER NOT NULL, count INTEGER NOT NULL, created_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS tokens (hash TEXT PRIMARY KEY, use TEXT NOT NULL, expires_at INTEGER NOT NULL)`,
];
export const createTables = () => db.batch(tables.map((sql) => db.prepare(sql)));

/** 公開中の内容が変わったので、作り置きのHTMLを使わないようにする */
export const touch = () => db.prepare(`UPDATE meta SET value = value + 1 WHERE key = 'revision'`);

export interface Picture {
  src: string;
  width: number;
  height: number;
  /** 幅800pxの縮小版 */
  small?: string;
  /** 共有カード用のjpg */
  card?: { path: string; width: number; height: number };
}

/** 画像のパスを、表示に使うURLと大きさに置き換えた、公開用の内容を作る */
export async function toView(kind: string, data: any, body: string, toc: unknown[]) {
  const paths = [data.cover, data.icon, data.image, data.header, ...(data.gallery ?? []).map((item: any) => item.image)];
  const thumb = kind === 'blog' ? (data.cover ?? firstImage(body)) : undefined;
  const keys = [...new Set([...paths, thumb].map((path) => path && imageKey(kind, path)).filter(Boolean))] as string[];
  const found = new Map<string, Picture>();
  if (keys.length) {
    // 1回に渡せる値は100個まで
    for (let i = 0; i < keys.length; i += 90) {
      const part = keys.slice(i, i + 90);
      const { results } = await db.prepare(`SELECT key, info FROM images WHERE key IN (${part.map(() => '?')})`).bind(...part).all<any>();
      for (const { key, info } of results) found.set(key, JSON.parse(info));
    }
  }
  const image = (path?: string) => (path ? found.get(imageKey(kind, path)!) : undefined);
  return {
    ...data,
    cover: image(data.cover),
    background: isBackground(data.cover) ? data.cover : undefined,
    icon: image(data.icon),
    image: image(data.image),
    header: image(data.header),
    gallery: data.gallery?.map((item: any) => ({ ...item, image: image(item.image) })).filter((item: any) => item.image),
    thumb: image(thumb),
    toc,
    hasText: !!body.trim(),
    excerpt: getExcerpt(body),
  };
}
export { clean };
