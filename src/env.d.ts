declare const __BUILD__: string;
declare namespace App {
  interface Locals {
    /** 管理画面のプレビュー。この記事だけ、公開前の内容で表示する */
    preview?: { kind: string; id: string };
  }
}
