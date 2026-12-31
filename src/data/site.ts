// サイト名、タブ、お知らせなど、仕組み側の設定。文章は管理画面（/admin/）で書く
export const site = {
  name: 'Zheneha',
};

// ナビのタブと、ページ上の見出し・副題。ナビはこの順に並ぶ（先頭の Home は Base.astro）
export const tabs = {
  about: { href: '/about/', label: 'About', subtitle: 'Zhenehaについて' },
  characters: { href: '/characters/', label: 'Character', subtitle: 'キャラ設定' },
  blog: { href: '/blog/', label: 'Blog', subtitle: 'ブログ' },
  works: { href: '/works/', label: 'Works', subtitle: '作ったもの' },
};


// このタグが1つでも付いたブログ記事を Home の「お知らせ」に出す
export const newsTags = ['お知らせ', '告知', '更新'];
export const newsLimit = 5;
