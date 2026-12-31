// 本文のMarkdownをHTMLにする。サーバーの処理時間を使わないよう、書いている端末のブラウザで行う
import { Marked } from 'marked';
import { imageKey } from '../lib/entry.mjs';

const escape = (text) => text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const entities = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: '\u00a0' };
const plain = (html) =>
  html
    .replace(/<[^>]*>/g, '')
    .replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (all, number, hex, name) => (number ? String.fromCodePoint(number) : hex ? String.fromCodePoint(parseInt(hex, 16)) : (entities[name] ?? all)));

/** images は { 'blog/x.jpg': { src, width, height } } */
export function render(kind, text, images) {
  const toc = [];
  const used = new Map();
  const marked = new Marked({
    gfm: true,
    renderer: {
      heading({ tokens, depth }) {
        const inner = this.parser.parseInline(tokens);
        const name = plain(inner).trim();
        const base = name.toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, '').replace(/ /g, '-');
        const count = used.get(base) ?? 0;
        used.set(base, count + 1);
        const slug = count ? `${base}-${count}` : base;
        if (depth === 2 || depth === 3) toc.push({ depth, slug, text: name });
        return `<h${depth} id="${escape(slug)}">${inner}</h${depth}>\n`;
      },
      image({ href, text: alt }) {
        let path = href;
        try {
          path = decodeURI(href);
        } catch {}
        const image = images[imageKey(kind, path.startsWith('images/') ? `./${path}` : path)];
        const size = image ? ` width="${image.width}" height="${image.height}"` : '';
        return `<img src="${escape(image?.src ?? href)}" alt="${escape(alt)}"${size} loading="lazy" decoding="async">`;
      },
    },
  });
  return { html: marked.parse(text), toc };
}
