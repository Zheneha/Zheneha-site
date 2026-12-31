// 記事・作品・キャラクター・Aboutの項目の確認と整理。scripts/entries.mjs の決まりを引き継いだもの
export class UserError extends Error {}

export const kinds = ['blog', 'works', 'characters', 'about'];
export const categories = ['イラスト', 'ロゴ', 'プログラム', '3D', '音楽'];
export const isSlug = (slug) => /^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug);
export const checkKind = (kind) => {
  if (!kinds.includes(kind)) throw new UserError('種類が正しくありません。');
  return kind;
};

// サーバーの時計は世界標準時なので、日本の日付に直す
export const today = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);

const letters = 'bcdfghjkmnpqrstvwxyz23456789';
export const randomSlug = (length = 6) => [...crypto.getRandomValues(new Uint8Array(length))].map((n) => letters[n % letters.length]).join('');

const isImagePath = (value) => typeof value === 'string' && /^(\.|\.\.\/(blog|works|characters|about))\/images\/[^\\/]+$/.test(value);
/** ブログの表紙で、画像の代わりに選べる汎用背景。一覧のカードにだけ出る（画像は content.ts で決めている） */
export const backgrounds = { default: '汎用背景（標準）', 'default-r18': '汎用背景（R18用）' };
export const isBackground = (value) => typeof value === 'string' && Object.hasOwn(backgrounds, value);
const isColor = (value) => /^(#[0-9a-f]{3,8}|[a-z]+)$/i.test(value);
const isNumber = (value, min, max) => typeof value === 'number' && value >= min && value <= max;
const text = (value) => (typeof value === 'string' && value.trim()) || undefined;
const list = (value) => (Array.isArray(value) ? value : []);

const checkPost = (kind, data) => {
  if (!text(data.title)) throw new UserError('タイトルを入力してください。');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data.date) || Number.isNaN(Date.parse(data.date))) throw new UserError('日付を入力してください。');
  if (!Array.isArray(data.tags) || data.tags.some((tag) => typeof tag !== 'string')) throw new UserError('タグが正しくありません。');
  if (data.cover && !isImagePath(data.cover) && !(kind === 'blog' && isBackground(data.cover))) throw new UserError('表紙の画像が正しくありません。');
  if (kind === 'works' && !categories.includes(data.category)) throw new UserError('種類を選んでください。');
  const { thumbnail } = data;
  if (thumbnail && !(isNumber(thumbnail.zoom, 0.01, 10) && isNumber(thumbnail.x, 0, 100) && isNumber(thumbnail.y, 0, 100))) {
    throw new UserError('カードの画像の位置が正しくありません。');
  }
};
const checks = {
  blog: (data) => checkPost('blog', data),
  works: (data) => checkPost('works', data),
  characters(data) {
    if (!text(data.name)) throw new UserError('名前を入力してください。');
    if (!Number.isFinite(data.order)) throw new UserError('並び順は数字で入力してください。');
    if (text(data.color) && !isColor(data.color.trim())) throw new UserError('色は #5768ed のように入力してください。');
    if (!isImagePath(data.icon)) throw new UserError('アイコンの画像を選んでください。');
    if (data.image && !isImagePath(data.image)) throw new UserError('大きな画像が正しくありません。');
    const names = list(data.profile).map(({ name }) => text(name));
    if (names.includes(undefined)) throw new UserError('プロフィールの項目名を入力してください。');
    if (new Set(names).size < names.length) throw new UserError('プロフィールに同じ項目名が2つあります。');
    if (list(data.gallery).some(({ image }) => !isImagePath(image))) throw new UserError('ギャラリーの画像を選んでください。');
  },
  about(data) {
    if (!text(data.tagline)) throw new UserError('Homeの一言を入力してください。');
    if (data.icon && !isImagePath(data.icon)) throw new UserError('アイコンの画像が正しくありません。');
    if (data.header && !isImagePath(data.header)) throw new UserError('ヘッダーの画像が正しくありません。');
    for (const { label, url, color } of list(data.links)) {
      if (!text(label)) throw new UserError('リンクの名前を入力してください。');
      if (text(url) && !/^(https?:\/\/|mailto:)\S+$/.test(url.trim())) throw new UserError(`${label} のURLは https:// から入力してください。`);
      if (text(color) && !isColor(color.trim())) throw new UserError(`${label} の色は #5768ed のように入力してください。`);
    }
  },
};

const pickPost = (data) => ({
  title: text(data.title),
  date: data.date,
  tags: list(data.tags),
  cover: data.cover || undefined,
  r18: data.r18 === true,
});
const picks = {
  blog: (data) => ({ ...pickPost(data), thumbnail: data.thumbnail || undefined }),
  works: (data) => ({ ...pickPost(data), category: data.category, description: text(data.description) }),
  characters: (data) => ({
    name: text(data.name),
    order: data.order,
    color: text(data.color),
    icon: data.icon,
    image: data.image || undefined,
    description: text(data.description),
    profile: list(data.profile).map(({ name, value }) => ({ name: text(name), value: text(value) ?? '' })),
    gallery: list(data.gallery).map(({ image, caption }) => ({ image, caption: text(caption) })),
    // オフのときは項目ごと省き、項目を足す前に公開したキャラと同じ内容にする
    r18: data.r18 === true || undefined,
    // Homeにアイコンを載せるか。省いてあれば載せる
    home: data.home === false ? false : undefined,
  }),
  about: (data) => ({
    tagline: text(data.tagline),
    icon: data.icon || undefined,
    header: data.header || undefined,
    tools: list(data.tools).map(text).filter(Boolean),
    links: list(data.links).map(({ label, url, color }) => ({ label: text(label), url: text(url) ?? '', color: text(color) })),
  }),
};

/** 正しくない項目があれば止め、決まった項目だけにして返す */
export function clean(kind, data) {
  checks[kind](data);
  return picks[kind](data);
}

/** ./images/x.jpg や ../works/images/x.jpg を、保存先の名前（blog/x.jpg）にする */
export function imageKey(kind, path) {
  const [, other, name] = path?.match(/^(?:\.|\.\.\/(\w+))\/images\/([^\\/]+)$/) ?? [];
  return name && `${other ?? kind}/${name}`;
}

/** 本文にある画像（出てくる順、重複なし） */
export function bodyImages(body) {
  const paths = [...body.matchAll(/!\[[^\]]*\]\((?:\.\/)?images\/([^)\s]+)/g)].map(([, name]) => {
    try {
      return `./images/${decodeURI(name)}`;
    } catch {
      return `./images/${name}`;
    }
  });
  return [...new Set(paths)];
}
/** 本文の最初の画像。表紙のないブログのカードに使う */
export const firstImage = (body) => bodyImages(body)[0];
