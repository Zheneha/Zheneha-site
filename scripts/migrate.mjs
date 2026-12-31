// src/content/ の文章と画像（バックアップのzipを開いたものでも同じ形）を、管理画面のデータとして入れる
// 使い方: SESSION=<ログイン中の印> node scripts/migrate.mjs <サイトのURL> [contentフォルダ]
// 中身は表示せず、件数だけを出す。同じ名前の記事・画像がすでにあれば、上書きせずに飛ばす
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { parse as parseYaml } from 'yaml'; // Astroと一緒に入る
import sharp from 'sharp'; // Astroと一緒に入る
import { render } from '../src/admin/markdown.mjs';

const [origin, folder = 'src/content'] = process.argv.slice(2);
const headers = { 'X-Editor': '1', Origin: origin, Cookie: `__Host-session=${process.env.SESSION}` };
async function call(path, options = {}) {
  const response = await fetch(`${origin}/admin/api/${path}`, { headers, ...options });
  const value = await response.json();
  if (!response.ok) throw new Error(`${path.split('?')[0]}: ${value.error}`);
  return value;
}
const post = (name, body) => call(`${name}/`, { method: 'POST', body: JSON.stringify(body) });

const names = (path, pattern) => (existsSync(path) ? readdirSync(path).filter((name) => pattern.test(name)) : []);
const entries = [];
const skipped = new Set(); // テンプレートの見本の画像
for (const kind of ['blog', 'works', 'characters', 'about']) {
  const files = kind === 'about' ? ['about.md'] : names(`${folder}/${kind}`, /\.md$/).map((name) => `${kind}/${name}`);
  for (const file of files) {
    const text = readFileSync(`${folder}/${file}`, 'utf8').replaceAll('\r\n', '\n').replace(/^\uFEFF/, '');
    const [, head, body = ''] = text.match(/^---\n([\s\S]*?)\n---(?:\n([\s\S]*))?$/) ?? [];
    if (head === undefined) throw new Error(`${file} の先頭の項目を読めません。`);
    if (file.includes('/_')) {
      for (const [, name] of text.matchAll(/images\/([^\s)"']+)/g)) skipped.add(`${kind}/${name}`);
      continue;
    }
    entries.push({ kind, id: file.split('/').pop().slice(0, -3), head, body });
  }
}

// 画像: 管理画面で取り込むときと同じく、2000pxまでに縮めたものと、縮小版・共有カード用を作る
const known = await call('images/');
const renamed = new Map();
let added = 0;
for (const kind of ['blog', 'works', 'characters', 'about']) {
  for (const name of names(`${folder}/${kind}/images`, /\.(avif|gif|jpe?g|png|svg|webp)$/i)) {
    if (skipped.has(`${kind}/${name}`)) continue;
    const bytes = readFileSync(`${folder}/${kind}/images/${name}`);
    const type = name.split('.').pop().toLowerCase();
    const keep = ['gif', 'svg', 'webp'].includes(type);
    const stem = name.slice(0, name.lastIndexOf('.')).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'image';
    let base = `${kind}/${stem}`;
    for (let n = 2; [...renamed.values()].some((key) => key.startsWith(`${base}.`)); n++) base = `${kind}/${stem}-${n}`;
    const key = `${base}.${keep ? type : 'webp'}`;
    renamed.set(`${kind}/${name}`, key);
    if (known[key]) continue;
    const image = sharp(bytes).rotate();
    const main = keep ? bytes : await image.clone().resize({ width: 2000, height: 2000, fit: 'inside', withoutEnlargement: true }).webp({ quality: 90 }).toBuffer();
    const { width, height } = await sharp(main).metadata();
    const info = { width, height };
    const parts = [[key, main]];
    if (width > 800 && type !== 'svg' && type !== 'gif') parts.push([(info.small = `${base}.small.webp`), await image.clone().resize(800).webp({ quality: 85 }).toBuffer()]);
    if (type !== 'svg') {
      const { data, info: size } = await image.clone().resize({ width: 1200, withoutEnlargement: true }).flatten({ background: '#fff' }).jpeg({ quality: 85 }).toBuffer({ resolveWithObject: true });
      info.card = { key: `${base}.card.jpg`, width: size.width, height: size.height };
      parts.push([info.card.key, data]);
    }
    for (const [part, body] of parts) await call(`image/?key=${encodeURIComponent(part)}`, { method: 'PUT', body });
    known[key] = await post('image-info', { key, info });
    added++;
  }
}

// 画像の形式を変えたので、文章の中の画像の名前も合わせる
const fix = (kind, text) =>
  text.replace(/((?:\.\/|\.\.\/(\w+)\/)?images\/)([^\s)"']+)/g, (all, path, other, name) => {
    let decoded = name;
    try {
      decoded = decodeURI(name);
    } catch {}
    const key = renamed.get(`${other ?? kind}/${decoded}`);
    return key ? path + key.split('/')[1] : all;
  });

const count = {};
for (const { kind, id, head, body } of entries) {
  const { draft, profile, date, ...data } = parseYaml(fix(kind, head));
  if (kind === 'characters') {
    data.profile = Object.entries(profile ?? {}).map(([name, value]) => ({ name, value: value == null ? '' : String(value) }));
    data.order ??= 0;
    data.gallery ??= [];
  }
  if (date) data.date = date instanceof Date ? date.toISOString().slice(0, 10) : String(date);
  if (kind === 'blog' || kind === 'works') data.tags = (data.tags ?? []).map(String);
  count[kind] ??= { added: 0, skipped: 0 };
  const { created } = await post('import', { kind, id, data });
  if (!created) {
    count[kind].skipped++;
    continue;
  }
  const text = fix(kind, body).trim();
  const { hash } = await call(`entry/?${new URLSearchParams({ kind, id })}`);
  await post('entry', { kind, id, hash, data, body: text, ...render(kind, text, known), publish: draft !== true });
  count[kind].added++;
}
console.log(JSON.stringify({ entries: count, images: { added, total: renamed.size } }));
