# site.zheneha.workers.dev

プロフィール/ブログ/作品/キャラ設定等を載せるポートフォリオ兼個人サイト

Astroで画面を作り、Cloudflare Workersで配信

## 仕組み

- 文章はD1（データベース）、画像はKVに配置(このリポジトリはコードと文書、サイトの部品の画像だけ)
- 記事の投稿と更新はサイトに付けた管理画面で行う、ログインはパスキー
- 管理画面で公開すると、次の表示のときにページのHTMLを作り直し、そのあとは使い回す

| 場所 | 内容 |
|---|---|
| `src/pages/` | 各ページと、管理画面のAPI |
| `src/admin/` | 管理画面 |
| `src/lib/` | データの読み書き、ログイン、一覧の組み立て |
| `src/styles/global.css` | サイトの見た目 |
| `src/data/site.ts` | サイト名、タブの名前、お知らせのタグ |
| `cloudflare.config.ts` | Workerの名前と、D1・KV・鍵の割り当て |

## 開発を始める

Node.js 22.23.4以上を使用

```sh
npm install
npm run dev
```

`http://localhost:4321/` を開く

手元のD1とKV（`.cloudflare/state/`）を使うので、公開中の内容には影響しない

管理画面 `/admin/` を手元で使うときは`.dev.vars` に、最初の端末を登録するためのコードを自分で決めて書く、16文字以上の英小文字と数字にする

```ini
SETUP_CODE=
```

## ビルド

```sh
npm run build
```

GitHub Actionsでも、pushとプルリクエストのたびに同じビルドを確認する(デプロイはしない)

## デプロイ

デプロイは手元から手動で行う

`.secrets` に`SETUP_CODE` と管理画面の入口のURLに使う `ADMIN_KEY` を用意

どちらのファイルもリポジトリには入れない

```sh
npx cf auth login --scopes user-details.read memberships.read account-settings.read account-analytics.read workers-scripts.read workers-scripts.write workers-kv-storage.read workers-kv-storage.write d1.read d1.write workers-tail.read
npm run deploy
```

記事の公開は管理画面だけで済み、デプロイは不要

## 権利

- 文章、画像、ロゴ、キャラクターの無断転載・再利用禁止
