# CLAUDE.md

個人サイト「Zheneha」（ブログ＋作品＋キャラクター）のプロジェクト。AstroをCloudflare Workers（Worker名 `site`、無料プラン）で動かし、`https://site.zheneha.workers.dev` で公開中。文章はD1、画像はKVに置き、スマホとPCのブラウザの管理画面（`/admin/`、パスキーでログイン）から編集・公開する。

## 前提

- 記事・作品・キャラクター・Aboutの文章と画像は、リポジトリに置かない。正本はCloudflareのD1とKV。リポジトリにはコード・文書・サイトの部品の画像（`src/assets/`）だけを置く
- Workersの無料プランで動かす前提。CPU時間の上限が1回10ミリ秒と短いので、Markdownの変換や画像の縮小など重い処理はブラウザ（管理画面）側で行う
- 将来移行しやすいよう、記事・作品の項目、URL、画像の置き方を単純に保ち、特殊なHTMLやCMS固有形式へ依存させない
- 依存パッケージは最小限に保つ
- 記事の公開は管理画面で行い、デプロイ（`npm run deploy`）は要らない。デプロイはコードを変えたときだけ手元から行う
- `.secrets` と `.dev.vars`（管理画面の入口と、最初の1台を登録するコード）はcommitしない

## 構成

- `src/lib/entry.mjs` — 各項目の定義と確認（ブログ: title, date, tags, cover, thumbnail, r18／作品: title, date, category（必須）, description, tags, cover, r18／キャラクター: name, order, icon, color, image, description, profile, gallery, r18, home／About: tagline, tools, links）
- `src/lib/db.ts` — D1の表と、公開する形への変換
- `src/middleware.ts` — 画像の配信、プレビュー、作ったHTMLの使い回し（公開・取り下げのあと、次の表示で作り直す）
- `src/lib/auth.ts` — パスキーのログイン
- `src/pages/admin/`、`src/admin/` — 管理画面と、その読み書きのAPI
- `src/data/site.ts` — 仕組み側の設定（サイト名、タブの名前と副題、お知らせ扱いのタグ）
- `src/lib/content.ts` — 記事・作品・キャラクター・Aboutの取得と並べ替え
- `src/lib/share.ts` — 共有カード（OGP）の画像と説明文
- `src/lib/thumbnail.mjs` — 一覧のカードの画像の拡大率と位置の計算（サイトと管理画面で共用）
- `src/lib/cards.ts` — 一覧のカードのHTML（処理時間を抑えるため文字列で組み立てる）
- `scripts/migrate.mjs` — Markdownと画像の形（管理画面のバックアップと同じ）を、D1とKVへ入れる
- `src/components/` — `Filter`（絞り込み・ページ分け）、`R18Toggle`、`ThemeToggle`、`PageTitle`（タブの見出し）、`CharacterLinks`（キャラクターへのリンクと画像の回転）、`CopyLink`（リンクのコピー）、`R18Gate`（R18の確認画面）
- `docs/design.md` — デザインの決定事項
- `src/layouts/Base.astro` — 共通レイアウト、ナビ、サイト名
- `src/styles/global.css` — 素のCSS。Tailwind等のCSSフレームワークは入れない
- `cloudflare.config.ts` — Worker名と、D1・KV・登録用コードの割り当て
- `public/` — 無加工でコピーされるファイル（favicon, robots.txt）

## 作業ルール

- 変更後は `npm run build` が通ることを確認する
- デザインの変更はCSSとレイアウトの範囲で行う
- 余白はHTML側のスペースで付けず、CSSのマージンや`gap`で付ける。矢印は疑似要素（`.has-arrow-left`／`.has-arrow-right`）で出す。デザインの決定事項は `docs/design.md` が正
- 公開ページは検索に出す（R18も含む）。管理画面・プレビュー・404は出さない

