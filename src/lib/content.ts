// 記事・作品・キャラクター・Aboutの取得はここに集約する。D1の公開中の内容だけを読む
import standard from '../assets/blog-default.svg';
import r18 from '../assets/blog-default-r18.svg';
import { newsLimit, newsTags } from '../data/site';
import { db, toView, type Picture } from './db';

type Locals = App.Locals;
export interface Entry {
  id: string;
  html: string;
  data: any;
}

const toEntry = (id: string, view: any, html = ''): Entry => ({
  id,
  html,
  data: { ...view, date: view.date && new Date(view.date) },
});

// プレビュー中の記事だけ、編集中の内容にする
async function draft({ preview }: Locals, kind: string, id?: string) {
  if (preview?.kind !== kind || (id && preview.id !== id)) return;
  const row = await db.prepare(`SELECT data, body, draft_html, toc FROM entries WHERE kind = ? AND id = ?`).bind(kind, preview.id).first<any>();
  return row && toEntry(preview.id, await toView(kind, JSON.parse(row.data), row.body, JSON.parse(row.toc)), row.draft_html);
}

// 一覧で使わない項目は、読み取る前にD1側で落とす
async function getList(locals: Locals, kind: string) {
  const { results } = await db.prepare(`SELECT id, json_remove(view, '$.toc', '$.excerpt', '$.profile', '$.gallery') AS view FROM entries WHERE kind = ? AND view IS NOT NULL`).bind(kind).all<any>();
  const entries = results.map(({ id, view }) => toEntry(id, JSON.parse(view)));
  const editing = await draft(locals, kind);
  return editing ? [...entries.filter(({ id }) => id !== editing.id), editing] : entries;
}

export async function getEntry(locals: Locals, kind: string, id: string) {
  const editing = await draft(locals, kind, id);
  if (editing) return editing;
  const row = await db.prepare(`SELECT view, html FROM entries WHERE kind = ? AND id = ? AND view IS NOT NULL`).bind(kind, id).first<any>();
  return row ? toEntry(id, JSON.parse(row.view), row.html) : undefined;
}

const byNewest = (a: Entry, b: Entry) => b.data.date - a.data.date || a.id.localeCompare(b.id);
export const getPosts = async (locals: Locals) => (await getList(locals, 'blog')).sort(byNewest);
export const getWorks = async (locals: Locals) => (await getList(locals, 'works')).sort(byNewest);
export const getCharacters = async (locals: Locals) => (await getList(locals, 'characters')).sort((a, b) => a.data.order - b.data.order);
export const getAbout = async (locals: Locals) =>
  (await getEntry(locals, 'about', 'about')) ?? toEntry('about', { tagline: '', tools: [], links: [] });

export async function getNews() {
  const { results } = await db
    .prepare(
      `SELECT id, json_object('title', view ->> 'title', 'date', view ->> 'date') AS view FROM entries
       WHERE kind = 'blog' AND view IS NOT NULL AND NOT (view ->> 'r18')
         AND EXISTS (SELECT 1 FROM json_each(view, '$.tags') WHERE value IN (${newsTags.map(() => '?')}))
       ORDER BY view ->> 'date' DESC, id LIMIT ?`,
    )
    .bind(...newsTags, newsLimit)
    .all<any>();
  return results.map(({ id, view }) => toEntry(id, JSON.parse(view)));
}

/** 前後の記事。通常の記事からR18の記事へはつなげない */
export async function getNeighbors({ id, data }: Entry) {
  const find = (order: string, compare: string, ids: string) =>
    db
      .prepare(
        `SELECT id, view ->> 'title' AS title FROM entries WHERE kind = 'blog' AND view IS NOT NULL AND id <> ?1 AND (?3 OR NOT (view ->> 'r18'))
         AND (view ->> 'date' ${compare} ?2 OR (view ->> 'date' = ?2 AND id ${ids} ?1)) ORDER BY view ->> 'date' ${order}, id ${order === 'ASC' ? 'DESC' : 'ASC'} LIMIT 1`,
      )
      .bind(id, formatDate(data.date), data.r18 ? 1 : 0);
  const [newer, older] = await db.batch<{ id: string; title: string }>([find('ASC', '>', '<'), find('DESC', '<', '>')]);
  return { newer: newer.results[0], older: older.results[0] };
}

// 重複を除き、使われている数の多い順に並べる
export function byFrequency(values: string[]) {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]).map(([value]) => value);
}

export const formatDate = (d: Date) => d.toISOString().slice(0, 10);

const backgrounds: Record<string, Picture> = { default: standard, 'default-r18': r18 };
// 一覧に出す画像。cover、本文の最初の画像、汎用背景の順に探す（前の2つは toView で決めている）。
// 汎用背景は管理画面で選んだもの。選んでいなければ、R18の記事にはR18用を使う
export const getThumbnail = ({ data }: Entry): Picture => data.thumb ?? backgrounds[data.background ?? (data.r18 ? 'default-r18' : 'default')];
