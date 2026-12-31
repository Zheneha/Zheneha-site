// ブログのカードに出す画像の、拡大率と位置。サイトと編集画面（scripts/editor/）の両方で使う

/** カードの画像の枠の比率（横 ÷ 縦）。変えるときは global.css の .cards .thumb も合わせる */
export const frameRatio = 2;

/** zoom は 1 で枠いっぱい。x・y は 0〜100 で、50 が中央 */
export const defaultThumbnail = { zoom: 1, x: 50, y: 50 };

/**
 * 枠の幅と高さを100としたときの、画像の大きさと位置
 * @param {{ width: number, height: number }} image
 * @param {{ zoom: number, x: number, y: number }} [thumbnail]
 */
export function placeThumbnail(image, { zoom, x, y } = defaultThumbnail) {
  const ratio = image.width / image.height;
  const width = Math.max(1, ratio / frameRatio) * zoom * 100;
  const height = Math.max(1, frameRatio / ratio) * zoom * 100;
  return { width, height, left: ((100 - width) * x) / 100, top: ((100 - height) * y) / 100 };
}

/** placeThumbnail の結果を style 属性の文字列にする */
export const toStyle = (/** @type {Record<string, number>} */ place) =>
  Object.entries(place).map(([key, value]) => `${key}: ${Number(value.toFixed(3))}%`).join('; ');
