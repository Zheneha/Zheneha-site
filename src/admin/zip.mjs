// バックアップ用のzip。中の画像はもう縮んでいるので、圧縮せずにまとめる
const table = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});
const crc32 = (bytes) => {
  let crc = ~0;
  for (const byte of bytes) crc = table[(crc ^ byte) & 255] ^ (crc >>> 8);
  return ~crc >>> 0;
};
const numbers = (...pairs) => {
  const view = new DataView(new ArrayBuffer(pairs.reduce((sum, [size]) => sum + size, 0)));
  let at = 0;
  for (const [size, value] of pairs) {
    if (size === 2) view.setUint16(at, value, true);
    else view.setUint32(at, value, true);
    at += size;
  }
  return new Uint8Array(view.buffer);
};

/** items は [{ name, bytes }] */
export function zip(items) {
  const parts = [];
  const index = [];
  let offset = 0;
  for (const { name, bytes } of items) {
    const file = new TextEncoder().encode(name);
    // 0x0800 はファイル名がUTF-8の印。日付は 1980-01-01
    const common = [[2, 20], [2, 0x0800], [2, 0], [2, 0], [2, 0x21], [4, crc32(bytes)], [4, bytes.length], [4, bytes.length], [2, file.length], [2, 0]];
    const head = numbers([4, 0x04034b50], ...common);
    parts.push(head, file, bytes);
    index.push(numbers([4, 0x02014b50], [2, 20], ...common, [2, 0], [2, 0], [2, 0], [4, 0], [4, offset]), file);
    offset += head.length + file.length + bytes.length;
  }
  const size = index.reduce((sum, part) => sum + part.length, 0);
  return new Blob([...parts, ...index, numbers([4, 0x06054b50], [2, 0], [2, 0], [2, items.length], [2, items.length], [4, size], [4, offset], [2, 0])], { type: 'application/zip' });
}

const quote = JSON.stringify; // YAMLの二重引用符の書き方としても正しい
/** 今のサイトと同じ形（先頭に項目、そのあとに本文）のMarkdownにする */
export function toMarkdown({ kind, data, body, live }) {
  const lines = [];
  for (const [key, value] of Object.entries(data)) {
    if (value === undefined || value === false || value === null) continue;
    if (key === 'date') lines.push(`date: ${value}`);
    else if (key === 'profile') {
      if (value.length) lines.push('profile:', ...value.map((item) => `  ${quote(item.name)}: ${item.value ? quote(item.value) : ''}`.trimEnd()));
    } else lines.push(`${key}: ${quote(value)}`);
  }
  if (!live && kind !== 'about') lines.push('draft: true');
  return `---\n${lines.join('\n')}\n---\n${body.trim() && `\n${body.trim()}\n`}`;
}
