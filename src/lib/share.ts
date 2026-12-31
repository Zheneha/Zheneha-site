// SNSなどで共有したときのカード（OGP）に使う画像
import type { Picture } from './db';
import about from '../assets/about-card.jpg';

// 画像のないページと、SVGなどカード用のjpgがない画像では、Aboutのヘッダー画像を使う
export const getShareImage = (image?: Picture, header?: Picture) =>
  image?.card ?? header?.card ?? { path: about.src, width: about.width, height: about.height };
