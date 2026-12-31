// 一覧のカードのHTML。件数が増えても処理時間が延びにくいよう、部品を使わず文字列で組み立てる
import { formatDate, getThumbnail, type Entry } from './content';
import { placeThumbnail, toStyle } from './thumbnail.mjs';
import type { Picture } from './db';

const escape = (value: unknown) => String(value).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const item = (tags: string[], r18: boolean, inner: string, year = '') =>
  `<li data-tags="${escape(JSON.stringify(tags))}"${year && ` data-year="${year}"`}${r18 ? ' data-r18="true" hidden' : ''}>${inner}</li>`;
// components/Photo.astro と同じ選び方
const photo = (image: Picture, width: number, style: string) =>
  `<img src="${escape(width <= 800 && image.small ? image.small : image.src)}" width="${width}" height="${Math.round((width * image.height) / image.width)}" loading="lazy" decoding="async" alt="" style="${style}">`;

export const blogCards = (posts: Entry[]) =>
  posts
    .map((entry) => {
      const { id, data } = entry;
      const image = getThumbnail(entry);
      const place = placeThumbnail(image, data.thumbnail);
      // 拡大したときもぼやけないよう、カードの幅800pxに合わせた大きさにする（元の画像より大きくはしない）
      const width = Math.min(image.width, Math.round(8 * place.width));
      const date = formatDate(data.date);
      return item(
        data.tags,
        data.r18,
        `<div class="thumb">${photo(image, width, toStyle(place))}</div><div class="card-body"><h2><a href="/blog/${id}/">${escape(data.title)}</a></h2><p class="meta"><time datetime="${date}">${date}</time> ${data.r18 ? '<span class="tag">R18</span> ' : ''}${data.tags.map((tag: string) => `<span class="tag">${escape(tag)}</span>`).join(' ')}</p></div>`,
        date.slice(0, 4),
      );
    })
    .join('');

export const workCards = (works: Entry[]) =>
  works
    .map(({ id, data }) => {
      const { cover, category } = data;
      const ratio = cover && cover.width / cover.height;
      return item(
        [category, ...data.tags],
        data.r18,
        `<div class="frame">${cover ? photo(cover, Math.round(480 * ratio), `--ratio: ${ratio}`) : `<span aria-hidden="true">${escape(category)}</span>`}</div><div class="card-body"><h2><a href="/works/${id}/">${escape(data.title)}</a></h2><p class="meta"><span>${escape(category)}</span> <span>${data.date.getUTCFullYear()}</span>${data.r18 ? ' <span>R18</span>' : ''}</p></div>`,
      );
    })
    .join('');
