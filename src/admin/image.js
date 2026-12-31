// 画像の取り込み。縮小はこの端末のブラウザで行う。描き直すので、写真に入っている撮影場所の記録も消える
const limit = 2000;

const load = (file) =>
  new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`${file.name} を画像として読めませんでした。`));
    image.src = URL.createObjectURL(file);
  });
const toBlob = (canvas, type) => new Promise((resolve) => canvas.toBlob(resolve, type, 0.85));

async function draw(image, width, height, type, background) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const context = canvas.getContext('2d');
  if (background) {
    context.fillStyle = background;
    context.fillRect(0, 0, canvas.width, canvas.height);
  }
  context.imageSmoothingQuality = 'high';
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return { blob: await toBlob(canvas, type), width: canvas.width, height: canvas.height };
}

/** 保存用・縮小版・共有カード用の3つを作る */
export async function prepare(file) {
  const image = await load(file);
  try {
    const width = image.naturalWidth || 300;
    const height = image.naturalHeight || 150;
    const kept = { 'image/gif': 'gif', 'image/svg+xml': 'svg' }[file.type];
    const scale = Math.min(1, limit / Math.max(width, height));
    // Safariはwebpを作れないので、そのときは透過のある形式ならpng、ほかはjpgにする
    const web = async (w, h) => {
      const made = await draw(image, w, h, 'image/webp');
      if (made.blob.type === 'image/webp') return made;
      return ['image/png', 'image/webp', 'image/avif'].includes(file.type) ? made : draw(image, w, h, 'image/jpeg');
    };
    const main = kept ? { blob: file, width, height } : await web(width * scale, height * scale);
    const small = !kept && main.width > 800 ? await web(800, (800 * height) / width) : undefined;
    const cardScale = Math.min(1, 1200 / width);
    const card = kept === 'svg' ? undefined : await draw(image, width * cardScale, height * cardScale, 'image/jpeg', '#fff');
    const extension = (blob) => kept ?? { 'image/webp': 'webp', 'image/png': 'png', 'image/jpeg': 'jpg' }[blob.type];
    return { main: { ...main, extension: extension(main.blob) }, small: small && { ...small, extension: extension(small.blob) }, card };
  } finally {
    URL.revokeObjectURL(image.src);
  }
}
