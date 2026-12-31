import { defaultThumbnail, placeThumbnail, toStyle } from '../lib/thumbnail.mjs';
import standardBackground from '../assets/blog-default.svg?url';
import r18Background from '../assets/blog-default-r18.svg?url';
import avatar from '../assets/avatar.jpg?url';
import header from '../assets/about-wide.webp?url';
import { bodyImages, firstImage, imageKey } from '../lib/entry.mjs';
import { prepare } from './image.js';
import { render } from './markdown.mjs';
import { toMarkdown, zip } from './zip.mjs';

const $ = (selector) => document.querySelector(selector);
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((child) => child !== undefined && child !== null));
  return node;
};
const maxZoom = 5;
const form = $('#form');
// 3つ目はスマホの下のタブに出すアイコンの線
const sections = [
  ['home', 'Home', 'M4 11l8-7 8 7v9h-5v-6H9v6H4z'],
  ['about', 'About', 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v5M12 8v.01'],
  ['characters', 'Character', 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 20c1-4 4-5 8-5s7 1 8 5'],
  ['blog', 'Blog', 'M6 3h12v18H6zM9 8h6M9 12h6M9 16h3'],
  ['works', 'Works', 'M4 5h16v14H4zM4 16l5-5 4 4 2-2 5 5M15 9v.01'],
];
const liveNames = { live: '公開中', changed: '公開後に変更あり', draft: '下書き' };
let state = { entries: [], categories: [] };
let images = {};
let section = 'blog';
let current; // 開いている記事
let read; // 入力欄の内容を集める
let dirty = false;
let busy = false;
const wide = matchMedia('(min-width: 60rem)');
const previewBox = $('#preview-box');
let frame = previewBox.querySelector('iframe');
let previewList = false;
const keepsPreview = () => localStorage.getItem('preview') !== 'off';

/* サーバーとのやり取り */

async function call(name, { method = 'GET', body, query } = {}) {
  let response;
  try {
    response = await fetch(`/admin/api/${name}/${query ? `?${new URLSearchParams(query)}` : ''}`, {
      method,
      headers: { 'X-Editor': '1' },
      body: body instanceof Blob ? body : body && JSON.stringify(body),
    });
  } catch {
    throw new Error('通信できませんでした。電波を確かめて、もう一度試してください。');
  }
  const value = await response.json().catch(() => ({ error: `サーバーでエラーが出ました（${response.status}）。` }));
  if (response.status === 401) showGate();
  if (!response.ok) throw new Error(value.error);
  return value;
}
const post = (name, body = {}) => call(name, { method: 'POST', body });

// 通知は、操作中の場所（開いている小窓、ログイン画面、上のバー）の決まった行に出し、ほかの要素に重ねない
let statusTimer;
let said = '';
function say(text, error = false) {
  clearTimeout(statusTimer);
  for (const line of document.querySelectorAll('.status')) line.textContent = '';
  const line = $('dialog:modal .status') ?? $(`${$('#gate').hidden ? '#bar' : '#gate'} .status`);
  line.textContent = said = text;
  line.classList.toggle('error', error);
  if (text) statusTimer = setTimeout(() => say(''), error ? 9000 : 2500);
}
// 同時に2つの操作を走らせない
async function run(task, text = '処理しています…') {
  if (busy) return;
  busy = true;
  document.body.inert = true;
  say(text);
  clearTimeout(statusTimer);
  try {
    await task();
    if (said === text) say('');
  } catch (error) {
    say(error.name === 'NotAllowedError' ? '取り消されました。' : error.message, true);
  } finally {
    busy = false;
    document.body.inert = false;
  }
}

/* パスキー */

const toBytes = (text) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const toText = (buffer) => btoa(String.fromCharCode(...new Uint8Array(buffer))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function register(code) {
  const { challenge, rpId, exclude } = await post('register-options', { code });
  const { response, id } = await navigator.credentials.create({
    publicKey: {
      challenge: toBytes(challenge),
      rp: { id: rpId, name: 'Zheneha' },
      user: { id: crypto.getRandomValues(new Uint8Array(16)), name: '管理画面', displayName: '管理画面' },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      excludeCredentials: exclude.map((key) => ({ type: 'public-key', id: toBytes(key) })),
    },
  });
  await post('register', {
    code,
    id,
    alg: response.getPublicKeyAlgorithm(),
    publicKey: toText(response.getPublicKey()),
    clientData: toText(response.clientDataJSON),
    authenticatorData: toText(response.getAuthenticatorData()),
  });
}

$('#login').onclick = () =>
  run(async () => {
    const { challenge, rpId } = await post('login-options');
    const { id, response } = await navigator.credentials.get({ publicKey: { challenge: toBytes(challenge), rpId, userVerification: 'required' } });
    await post('login', { id, clientData: toText(response.clientDataJSON), authenticatorData: toText(response.authenticatorData), signature: toText(response.signature) });
    await start();
  });
$('#setup').onsubmit = (event) => {
  event.preventDefault();
  run(async () => {
    await register(event.target.code.value);
    event.target.reset();
    await start();
  });
};
$('#add-key').onclick = () => run(async () => {
  const { code, path } = await post('invite');
  const dialog = $('#dialog');
  const step = (text) => el('li', { textContent: text });
  dialog.oncancel = null;
  dialog.replaceChildren(el('form', { method: 'dialog' },
    el('h2', { textContent: '別の端末を追加' }),
    el('ol', {}, step(`追加する端末で ${location.origin}${path} を開く`), step('「この端末を登録する」を開き、次のコードを入力する'), step('指紋・顔・PINで登録する')),
    el('p', { className: 'code', textContent: code }),
    el('p', { className: 'hint', textContent: '10分間、1台だけに使えます。ほかの人には教えないでください。' }),
    el('button', { className: 'primary', textContent: '閉じる' })));
  dialog.showModal();
});
$('#logout').onclick = () => leave(() => run(async () => {
  await post('logout');
  showGate();
}));

function showGate() {
  $('#app').hidden = true;
  $('#gate').hidden = false;
}

/* 画面の移動 */

function ask(text, yes, no = 'やめる') {
  return new Promise((resolve) => {
    const dialog = $('#dialog');
    const ok = el('button', { type: 'button', className: 'primary', textContent: yes });
    const cancel = el('button', { type: 'button', textContent: no });
    dialog.replaceChildren(el('form', {}, el('p', { textContent: text }), el('div', { className: 'row' }, cancel, ok)));
    const answer = (value) => (dialog.close(), resolve(value));
    ok.onclick = () => answer(true);
    cancel.onclick = () => answer(false);
    // Escキーや端末の「戻る」で閉じたとき
    dialog.oncancel = () => resolve(false);
    dialog.showModal();
  });
}
async function leave(next) {
  if (busy) return;
  if (dirty && !(await ask('保存していない変更があります。破棄して移動しますか？', '破棄する', '戻る'))) return;
  if (dirty) forget();
  setDirty(false);
  next();
}
addEventListener('beforeunload', (event) => dirty && event.preventDefault());

async function start() {
  [state, images] = await Promise.all([call('state'), call('images')]);
  $('#gate').hidden = true;
  $('#app').hidden = false;
  return route(location.hash);
}
function route(hash) {
  const [, kind, id] = hash.match(/^#(\w+)(?:\/([\w-]+))?$/) ?? [];
  if (id && state.entries.some((entry) => entry.kind === kind && entry.id === id)) return open(kind, id);
  return go(sections.some(([name]) => name === kind) ? kind : 'blog');
}

// 一覧から開いたときだけ履歴を足し、端末の「戻る」で一覧に戻れるようにする
let returning = false;
const setHash = (hash, add = false) => (add ? history.pushState({ added: true }, '', hash) : history.replaceState(history.state, '', hash));
addEventListener('popstate', () => {
  if (returning) return (returning = false);
  if ($('#app').hidden) return;
  // 「戻る」を取り消して、今の画面にとどまる
  const stay = () => {
    returning = true;
    history.forward();
  };
  if (busy) return stay();
  if (previewBox.matches(':modal')) return stay(), hidePreview();
  if (dirty) return stay(), leave(() => history.back());
  run(() => route(location.hash), '読み込んでいます…');
});
$('#back').onclick = () => leave(() => (history.state?.added ? history.back() : run(() => go(section), '読み込んでいます…')));
$('#menu').addEventListener('click', () => $('#menu').matches(':popover-open') && $('#menu').hidePopover());

/** 今の画面に合わせて、バーとタブの出し分けを変える */
function show(screen) {
  $('#app').dataset.screen = screen; // list（一覧）、page（HomeとAbout）、entry（1件の編集）
  $('#listing').hidden = $('#new').hidden = screen !== 'list';
  $('#editor').hidden = $('#actions').hidden = $('#entry-tools').hidden = screen === 'list';
  $('#back').hidden = screen !== 'entry';
  drawSections();
}
async function go(name) {
  section = name;
  if (name === 'home' || name === 'about') return open('about', 'about');
  current = undefined;
  hidePreview();
  setHash(`#${name}`);
  show('list');
  state = await call('state');
  drawList();
}
function drawSections() {
  $('#sections').replaceChildren(
    ...sections.map(([name, title, path]) => {
      const button = el('button', { type: 'button', innerHTML: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg><span>${title}</span>`, onclick: () => leave(() => run(() => go(name), '読み込んでいます…')) });
      if (name === section) button.ariaCurrent = 'page';
      return button;
    }),
  );
}

const sectionName = () => sections.find(([name]) => name === section)[1];
function drawList() {
  $('#heading').textContent = sectionName();
  const word = $('#search').value.trim().toLowerCase();
  const all = state.entries.filter(({ kind }) => kind === section);
  const found = all
    .filter(({ title, tags }) => [title, ...tags].join(' ').toLowerCase().includes(word))
    .sort(section === 'characters' ? (a, b) => a.order - b.order : (a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
  $('#rows').replaceChildren(
    ...found.map(({ kind, id, title, date, live, r18 }) =>
      el('li', {}, el('button', { type: 'button', onclick: () => run(() => open(kind, id), '読み込んでいます…') },
        el('span', { textContent: title }),
        el('span', { className: 'hint', textContent: [date, liveNames[live], r18 && 'R18'].filter(Boolean).join('・') }))),
    ),
  );
  $('#live').textContent = `${all.length}件`;
  $('#empty').textContent = found.length ? '' : all.length ? '見つからない' : 'まだない';
}
$('#search').oninput = drawList;

$('#new').onclick = () => {
  const dialog = $('#dialog');
  const character = section === 'characters';
  const title = el('input', { required: true });
  const slug = el('input', { required: true, pattern: '[a-z0-9]+(-[a-z0-9]+)*', autocapitalize: 'none', title: '半角の英小文字・数字・ハイフン' });
  const icon = character ? imageField('アイコン') : undefined;
  const make = el('form', {},
    el('h2', { textContent: '新規作成' }),
    el('label', {}, character ? '名前' : 'タイトル', title),
    section === 'blog' ? undefined : el('label', {}, 'URLに使う名前（半角の英小文字・数字・ハイフン）', slug),
    icon?.node,
    el('p', { className: 'status', role: 'status' }),
    el('div', { className: 'row' }, el('button', { type: 'button', textContent: 'やめる', onclick: () => dialog.close() }), el('button', { className: 'primary', textContent: '下書きを作る' })));
  make.onsubmit = (event) => {
    event.preventDefault();
    run(async () => {
      const { kind, id } = await post('new', { kind: section, title: title.value, slug: slug.value, icon: icon?.value() });
      dialog.close();
      await open(kind, id);
    });
  };
  dialog.oncancel = null;
  dialog.replaceChildren(make);
  dialog.showModal();
};

/* 画像 */

const newImageName = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
async function upload(file) {
  const kind = current?.kind ?? section;
  const made = await prepare(file);
  const name = `${kind}/${newImageName()}`;
  const key = `${name}.${made.main.extension}`;
  const parts = [[key, made.main]];
  const info = { width: made.main.width, height: made.main.height };
  if (made.small) parts.push([(info.small = `${name}.small.${made.small.extension}`), made.small]);
  if (made.card) {
    info.card = { key: `${name}.card.jpg`, width: made.card.width, height: made.card.height };
    parts.push([info.card.key, made.card]);
  }
  for (const [key, { blob }] of parts) await call('image', { method: 'PUT', query: { key }, body: blob });
  images = { [key]: await post('image-info', { key, info }), ...images };
  return `./images/${key.split('/')[1]}`;
}
const imageTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/svg+xml', 'image/avif'];
const takeFiles = (files, done) => run(async () => {
  const usable = files.filter(({ type }) => imageTypes.includes(type));
  for (const file of usable) done(await upload(file));
  if (usable.length < files.length) throw new Error(`${files.length - usable.length}件は取り込めませんでした。使える画像は jpg・png・webp・gif・svg・avif です。`);
}, '画像を取り込んでいます…');
function pickFiles(done, multiple = false) {
  const input = el('input', { type: 'file', accept: imageTypes.join(), multiple });
  input.onchange = () => takeFiles([...input.files], done);
  input.click();
}
const hasFiles = ({ dataTransfer }) => dataTransfer?.types.includes('Files');
// node の上に画像ファイルを落とすと取り込む。before は、取り込む前に一度だけ呼ぶ
function dropFiles(node, done, before = () => {}) {
  const mark = (on) => node.classList.toggle('dropping', on);
  node.addEventListener('dragover', (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'copy';
    mark(true);
  });
  node.addEventListener('dragleave', ({ relatedTarget }) => node.contains(relatedTarget) || mark(false));
  node.addEventListener('drop', (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    event.stopPropagation();
    mark(false);
    before(event);
    takeFiles([...event.dataTransfer.files], done);
  });
}
// 欄の外に落としたとき、ブラウザが画像を開いて編集画面から離れないようにする
for (const type of ['dragover', 'drop']) {
  addEventListener(type, (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'none';
  });
}
// 画面の中の画像をつかんでも、ファイルとして取り込まない
addEventListener('dragstart', (event) => event.target instanceof HTMLImageElement && event.preventDefault());
// サイトの仕組み側に入っている標準の画像
const standards = { default: standardBackground, 'default-r18': r18Background, avatar, header };
const urlOf = (path) => standards[path] ?? images[imageKey(current?.kind ?? section, path)]?.src;

const iconButton = (label, path, onclick) => el('button', { type: 'button', className: 'icon', title: label, ariaLabel: label, innerHTML: `<svg viewBox="0 -960 960 960" aria-hidden="true"><path d="${path}"/></svg>`, onclick });
// Google Material Symbols (Rounded) の add_photo_alternate、drag_indicator、close、more_vert
const importIcon = 'M480-480ZM200-120q-33 0-56.5-23.5T120-200v-560q0-33 23.5-56.5T200-840h280q17 0 28.5 11.5T520-800q0 17-11.5 28.5T480-760H200v560h560v-280q0-17 11.5-28.5T800-520q17 0 28.5 11.5T840-480v280q0 33-23.5 56.5T760-120H200Zm40-160h480L570-480 450-320l-90-120-120 160Zm440-400h-40q-17 0-28.5-11.5T600-720q0-17 11.5-28.5T640-760h40v-40q0-17 11.5-28.5T720-840q17 0 28.5 11.5T760-800v40h40q17 0 28.5 11.5T840-720q0 17-11.5 28.5T800-680h-40v40q0 17-11.5 28.5T720-600q-17 0-28.5-11.5T680-640v-40Z';
const gripIcon = 'M360-160q-33 0-56.5-23.5T280-240q0-33 23.5-56.5T360-320q33 0 56.5 23.5T440-240q0 33-23.5 56.5T360-160Zm240 0q-33 0-56.5-23.5T520-240q0-33 23.5-56.5T600-320q33 0 56.5 23.5T680-240q0 33-23.5 56.5T600-160ZM360-400q-33 0-56.5-23.5T280-480q0-33 23.5-56.5T360-560q33 0 56.5 23.5T440-480q0 33-23.5 56.5T360-400Zm240 0q-33 0-56.5-23.5T520-480q0-33 23.5-56.5T600-560q33 0 56.5 23.5T680-480q0 33-23.5 56.5T600-400ZM360-640q-33 0-56.5-23.5T280-720q0-33 23.5-56.5T360-800q33 0 56.5 23.5T440-720q0 33-23.5 56.5T360-640Zm240 0q-33 0-56.5-23.5T520-720q0-33 23.5-56.5T600-800q33 0 56.5 23.5T680-720q0 33-23.5 56.5T600-640Z';
const closeIcon = 'M480-424 284-228q-11 11-28 11t-28-11q-11-11-11-28t11-28l196-196-196-196q-11-11-11-28t11-28q11-11 28-11t28 11l196 196 196-196q11-11 28-11t28 11q11 11 11 28t-11 28L536-480l196 196q11 11 11 28t-11 28q-11 11-28 11t-28-11L480-424Z';
const moreIcon = 'M480-160q-33 0-56.5-23.5T400-240q0-33 23.5-56.5T480-320q33 0 56.5 23.5T560-240q0 33-23.5 56.5T480-160Zm0-240q-33 0-56.5-23.5T400-480q0-33 23.5-56.5T480-560q33 0 56.5 23.5T560-480q0 33-23.5 56.5T480-400Zm0-240q-33 0-56.5-23.5T400-720q0-33 23.5-56.5T480-800q33 0 56.5 23.5T560-720q0 33-23.5 56.5T480-640Z';

// 三点リーダのメニュー。items は、開くたびに [表示名, 動作, 赤字にするか] の並びを返す
function moreMenu(label, items) {
  const menu = el('div', { className: 'more-menu', popover: 'auto' });
  const open = iconButton(label, moreIcon);
  open.classList.add('round');
  open.popoverTargetElement = menu;
  const close = () => menu.hidePopover();
  menu.onbeforetoggle = ({ newState }) => {
    if (newState !== 'open') return removeEventListener('scroll', close, true);
    menu.replaceChildren(...items().map(([textContent, action, danger]) => el('button', { type: 'button', textContent, className: danger ? 'danger' : '', onclick: () => (close(), action()) })));
    // ボタンの右端に揃え、画面の下に入らなければ上に出す
    const { top, bottom, right } = open.getBoundingClientRect();
    const width = 176;
    menu.style.width = `${width}px`;
    menu.style.left = `${Math.max(8, right - width)}px`;
    const above = bottom + menu.childElementCount * 44 + 16 > innerHeight;
    menu.style.top = above ? 'auto' : `${bottom + 4}px`;
    menu.style.bottom = above ? `${innerHeight - top + 4}px` : 'auto';
    addEventListener('scroll', close, true);
  };
  return [open, menu];
}
// 新規作成の小窓の中では、確認の小窓を重ねて出せないので省く
const confirmFor = (node, text, yes) => (node.closest('#dialog') ? true : ask(text, yes));

// 画像の欄。画像があるときは右上の三点リーダから入れ替え・削除、ないときは追加のボタンを出す。
// fallback は、選んでいないときにサイトに出る画像。reset は、選んでいない状態に戻す操作の名前（なければ戻せない）。
// choices（[表示名, 値, 見本] の並び）を渡すと、その中からも選べる
function imageField(name, value = '', { reset, changed = () => {}, choices, fallback = () => {} } = {}) {
  const added = value ? [['今の画像', value]] : [];
  const picture = el('img', { alt: '' });
  const set = (next) => {
    value = next;
    draw();
    changed();
    setDirty(true);
  };
  const pick = () => pickFiles((path) => (added.push(['取り込み', path]), set(path)));
  const menu = moreMenu(`${name}: 画像の操作`, () => [
    ['画像を入れ替え', async () => (!value || (await confirmFor(box, '今の画像を、別の画像に入れ替えますか？', '画像を選ぶ'))) && pick()],
    ...(reset && value ? [[reset, async () => (await confirmFor(box, reset === '表紙を外す' ? '表紙を外しますか？' : `今の画像を外しますか？（${reset}）`, '外す')) && ((added.length = 0), set('')), true]] : []),
  ]);
  const shown = el('div', { className: 'picture' }, picture, ...menu);
  const empty = iconButton(`${name}: 画像を追加`, importIcon, pick);
  empty.classList.add('add-image');
  const tiles = choices && el('div', { className: 'tiles', role: 'group', ariaLabel: `${name}の候補` });
  const box = el('fieldset', {}, el('span', { textContent: name }), shown, empty, tiles);
  let drawn;
  const draw = () => {
    const url = urlOf(value || fallback());
    shown.hidden = !url;
    empty.hidden = !!url;
    if (url && picture.getAttribute('src') !== url) picture.src = url;
    if (!tiles) return;
    const listed = choices();
    const all = [...listed, ...added.filter(([, path]) => !listed.some(([, other]) => other === path))];
    // 今の画像のほかに選べるものがなければ、並びごと隠す
    tiles.hidden = !listed.length && all.every(([, path]) => path === value);
    // 本文を1文字打つたびに作り直さない
    if (drawn !== (drawn = JSON.stringify([all, value]))) {
      tiles.replaceChildren(...all.map(([label, path, shown = path]) => {
        const src = urlOf(shown);
        return el('button', { type: 'button', ariaPressed: String(path === value), onclick: () => set(path) }, src ? el('img', { src, alt: '' }) : el('i'), el('span', { textContent: label }));
      }));
    }
  };
  draw();
  return { value: () => value || undefined, node: box, draw };
}

/* 入力欄 */

function textField(name, value = '', props = {}) {
  const input = el(props.rows ? 'textarea' : 'input', { value: value ?? '', ...props });
  return { input, value: () => input.value, node: el('label', {}, name, input) };
}
// 並べる項目の中では、名前を欄の中に薄く出して場所を取らない
function cellField(name, value = '', props = {}) {
  const field = textField(name, value, { placeholder: name, ariaLabel: name, ...props });
  return { ...field, node: field.input };
}
function checkField(name, value) {
  const input = el('input', { type: 'checkbox', checked: !!value });
  return { value: () => input.checked, node: el('label', { className: 'check' }, input, name) };
}
function colorField(name, value = '') {
  const field = textField(name, value, { autocapitalize: 'none', placeholder: '#5768ed' });
  const picker = el('input', { type: 'color', ariaLabel: `${name}を選ぶ`, value: /^#[0-9a-f]{6}$/i.test(value ?? '') ? value : '#5768ed' });
  picker.oninput = () => (field.input.value = picker.value);
  field.node = el('div', { className: 'color-field' }, el('span', { textContent: name }), el('div', { className: 'color' }, field.input, picker));
  field.input.ariaLabel = name;
  return field;
}
// つまみ（grip）で、同じ並びの中の row を動かす
function sortable(row, grip) {
  // row 自体を入れ直すとドラッグが切れるので、隣のほうを反対側へ移す
  const swap = (step) => {
    const other = step < 0 ? row.previousElementSibling : row.nextElementSibling;
    if (!other) return false;
    step < 0 ? row.after(other) : row.before(other);
    setDirty(true);
    return true;
  };
  grip.onkeydown = (event) => {
    const step = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[event.key];
    if (!step) return;
    event.preventDefault();
    if (swap(step)) row.scrollIntoView({ block: 'nearest' });
    grip.focus();
  };
  grip.onpointerdown = (event) => {
    if (event.button || !event.isPrimary) return;
    event.preventDefault();
    grip.focus({ preventScroll: true });
    grip.setPointerCapture(event.pointerId);
    const scroller = row.closest('main');
    let { clientX: x, clientY: y } = event;
    const grid = row.classList.contains('tile');
    const held = row.getBoundingClientRect();
    const [holdX, holdY] = [x - held.left, y - held.top];
    let start = y + scroller.scrollTop;
    let frameId;
    row.classList.add('dragging');
    const middle = (node) => node.offsetTop + node.offsetHeight / 2;
    const placeInGrid = () => {
      const over = [...row.parentElement.children].find((node) => {
        const { left, right, top, bottom } = node.getBoundingClientRect();
        return node !== row && x >= left && x <= right && y >= top && y <= bottom;
      });
      if (over) {
        const step = row.compareDocumentPosition(over) & Node.DOCUMENT_POSITION_FOLLOWING ? 1 : -1;
        for (let next; next !== over; ) {
          next = step < 0 ? row.previousElementSibling : row.nextElementSibling;
          swap(step);
        }
      }
      const area = row.offsetParent.getBoundingClientRect();
      row.style.translate = `${x - holdX - area.left - row.offsetLeft}px ${y - holdY - area.top - row.offsetTop}px`;
    };
    const place = () => {
      if (grid) return placeInGrid();
      let moved = y + scroller.scrollTop - start;
      for (let step; ; ) {
        const top = row.offsetTop + moved;
        const { previousElementSibling: before, nextElementSibling: after } = row;
        step = before && top < middle(before) ? -1 : after && top + row.offsetHeight > middle(after) ? 1 : 0;
        if (!step) break;
        const from = row.offsetTop;
        swap(step);
        start += row.offsetTop - from;
        moved -= row.offsetTop - from;
      }
      // 並びの外へは出さない
      const box = row.parentElement;
      const first = box.firstElementChild.offsetTop - row.offsetTop;
      const last = box.lastElementChild.offsetTop + box.lastElementChild.offsetHeight - row.offsetTop - row.offsetHeight;
      row.style.translate = `0 ${Math.min(last, Math.max(first, moved))}px`;
    };
    // 端まで動かしたら、画面のほうを送る
    const tick = () => {
      const { top, bottom } = scroller.getBoundingClientRect();
      const speed = y < top + 48 && row.previousElementSibling ? -8 : y > bottom - 48 && row.nextElementSibling ? 8 : 0;
      if (speed) {
        scroller.scrollTop += speed;
        place();
      }
      frameId = requestAnimationFrame(tick);
    };
    frameId = requestAnimationFrame(tick);
    grip.onpointermove = (next) => {
      ({ clientX: x, clientY: y } = next);
      place();
    };
    grip.onlostpointercapture = () => {
      cancelAnimationFrame(frameId);
      grip.onpointermove = grip.onlostpointercapture = null;
      row.classList.remove('dragging');
      row.style.translate = '';
    };
  };
}
// 増やしたり並べ替えたりできる項目。make は1件分の入力欄を作る
// pick を渡すと、「追加」で先に画像を選び、選んだ数だけ増やす
function listField(name, items = [], make) {
  const box = el('div', { className: 'items' });
  const rows = new Map();
  const add = (item) => {
    const fields = make(item);
    const grip = iconButton('ドラッグで並べ替え（キーボードは上下の矢印）', gripIcon);
    const remove = iconButton('外す', closeIcon, () => (rows.delete(row), row.remove(), setDirty(true)));
    const row = el('div', { className: 'item' }, grip, el('div', { className: 'cells' }, ...fields.nodes), remove);
    grip.classList.add('grip');
    sortable(row, grip);
    rows.set(row, fields);
    box.append(row);
  };
  items.forEach(add);
  return {
    value: () => [...box.children].map((row) => rows.get(row).value()),
    node: el('fieldset', {}, el('span', { textContent: name }), box, el('button', { type: 'button', textContent: '追加', onclick: () => (add({}), setDirty(true)) })),
  };
}
// ギャラリー。画像を横に並べ、右上の三点リーダで入れ替え・削除、左上のつまみで並べ替える。最後の枠で追加する
function galleryField(name, items = []) {
  const box = el('div', { className: 'gallery-items' });
  const rows = new Map();
  const add = ({ image, caption }) => {
    const picture = el('img', { alt: '', src: urlOf(image) ?? '' });
    const text = el('input', { value: caption ?? '', placeholder: '説明文', ariaLabel: '説明文', oninput: () => setDirty(true) });
    const grip = iconButton('ドラッグで並べ替え（キーボードは矢印）', gripIcon);
    grip.classList.add('grip', 'round');
    const menu = moreMenu('画像の操作', () => [
      ['画像を入れ替え', async () => (await ask('今の画像を、別の画像に入れ替えますか？ 説明文は残ります。', '画像を選ぶ')) && pickFiles((path) => {
        image = path;
        picture.src = urlOf(path);
        setDirty(true);
      })],
      ['削除', async () => {
        if (!(await ask('この画像と説明文を、ギャラリーから削除しますか？', '削除する'))) return;
        rows.delete(tile);
        tile.remove();
        setDirty(true);
      }, true],
    ]);
    const tile = el('div', { className: 'tile' }, el('div', { className: 'picture' }, picture, grip, ...menu), text);
    sortable(tile, grip);
    rows.set(tile, () => ({ image, caption: text.value }));
    box.append(tile);
  };
  items.forEach(add);
  const take = (image) => (add({ image }), setDirty(true));
  const more = iconButton('画像を追加（ドラッグアンドドロップもできる）', importIcon, () => pickFiles(take, true));
  more.classList.add('add-image');
  const node = el('fieldset', {}, el('span', { textContent: name }), el('div', { className: 'gallery-field' }, box, more));
  dropFiles(node, take);
  return { value: () => [...box.children].map((tile) => rows.get(tile)()), node };
}
const pair = (...entries) => (item) => {
  const fields = entries.map(([key, make]) => [key, make(item[key])]);
  return { nodes: fields.map(([, field]) => field.node), value: () => Object.fromEntries(fields.map(([key, field]) => [key, field.value()])) };
};

function bodyField(name, value, changed) {
  const field = textField(name, value, { rows: 12, name: 'body' });
  const area = field.input;
  // 選んでいた文字は、書き換えたあとも選んだままにする（続けて別のボタンも押せる）
  const replace = (start, end, text, from, to) => {
    area.focus();
    area.setSelectionRange(start, end);
    // 端末の「元に戻す」が効く入れ方を先に試す
    if (!document.execCommand('insertText', false, text)) area.setRangeText(text, start, end, 'end');
    area.setSelectionRange(from, to);
    changed();
    setDirty(true);
  };
  const insert = (before, after = '') => {
    const { selectionStart: from, selectionEnd: to, value } = area;
    replace(from, to, before + value.slice(from, to) + after, from + before.length, to + before.length);
  };
  // 見出し・リスト・引用の記号は、選んでいる行の先頭に付ける。もう付いていれば外す
  const mark = (sign) => {
    const { selectionStart: from, selectionEnd: to, value } = area;
    const start = value.lastIndexOf('\n', from - 1) + 1;
    const lines = value.slice(start, to).split('\n');
    const target = (line) => line || lines.length === 1;
    const remove = lines.filter(target).every((line) => line.startsWith(sign));
    const text = lines.map((line) => (!target(line) ? line : remove ? line.slice(sign.length) : sign + line)).join('\n');
    const moved = lines[0] || lines.length === 1 ? (remove ? -sign.length : sign.length) : 0;
    replace(start, to, text, Math.max(start, from + moved), start + text.length);
  };
  area.addEventListener('input', changed);
  // 画像が文と同じ段落に入って横に並ばないよう、前後に足りない分だけ改行を補い、空の行で分ける
  const insertImage = (path) => {
    const { selectionStart: from, value } = area;
    const [above, below] = [value.slice(0, from), value.slice(from)];
    const lead = !above || above.endsWith('\n\n') ? '' : above.endsWith('\n') ? '\n' : '\n\n';
    const trail = below.startsWith('\n\n') ? '' : !below || below.startsWith('\n') ? '\n' : '\n\n';
    insert(`${lead}![](${path})${trail}`);
  };
  // 文の途中で切れないよう、落とした行の終わりに入れる。落とした位置が分からないブラウザでは、カーソルのある行
  dropFiles(area, insertImage, ({ clientX, clientY }) => {
    const point = document.caretPositionFromPoint?.(clientX, clientY);
    const at = point?.offsetNode === area ? point.offset : area.selectionEnd;
    const end = area.value.indexOf('\n', at);
    const caret = end < 0 ? area.value.length : end;
    area.setSelectionRange(caret, caret);
  });
  const button = (textContent, onclick) => el('button', { type: 'button', textContent, onclick });
  const tools = el('div', { className: 'row' },
    button('画像', () => pickFiles(insertImage, true)),
    button('見出し', () => mark('## ')), button('太字', () => insert('**', '**')), button('リンク', () => insert('[', '](https://)')),
    button('リスト', () => mark('- ')), button('引用', () => mark('> ')));
  // 押しても入力欄から離れず、キーボードが閉じないようにする
  tools.onmousedown = $('#format').onmousedown = (event) => event.preventDefault();
  field.node = el('div', { className: 'body' }, field.node);
  // 広い画面では入力欄の上、狭い画面では入力中だけキーボードのすぐ上（#format）に出す
  placeFormat = () => {
    if (wide.matches) field.node.prepend(tools);
    $('#format').replaceChildren(...(wide.matches ? [] : [tools, button('完了', () => area.blur())]));
  };
  placeFormat();
  return field;
}
let placeFormat = () => {};

// ブログのカードでの見え方。枠の中でドラッグして移動し、スライダーで拡大・縮小する
function thumbnailField(value, source) {
  const picture = el('img', { alt: '' });
  const frame = el('div', { className: 'frame', tabIndex: 0, role: 'button' }, picture);
  const zoom = el('input', { type: 'range', step: 0.01, max: maxZoom, ariaLabel: '大きさ' });
  const none = el('p', { className: 'hint', textContent: '表紙か本文の画像を使うと、位置を調整できます。汎用背景は調整できません。' });
  const reset = el('button', { type: 'button', textContent: '元に戻す', onclick: () => set(defaultThumbnail) });
  const guide = el('p', { className: 'hint' });
  const tools = el('div', { className: 'card-tools' }, frame, guide, zoom, reset);
  // スクロール中に触れただけで動かないように、枠を一度押して選ぶまでは動かさない。枠の外に触れると終わる
  const outside = (event) => !tools.contains(event.target) && select(false);
  const select = (on) => {
    tools.classList.toggle('selected', on);
    zoom.disabled = reset.disabled = !on;
    frame.ariaPressed = String(on);
    guide.textContent = on ? 'ドラッグで移動、下のつまみで大きさを変える' : '画像を押すと調整できる';
    document[on ? 'addEventListener' : 'removeEventListener']('pointerdown', outside, true);
  };
  select(false);
  frame.onclick = () => select(true);
  frame.onkeydown = ({ key }) => {
    if (key === 'Enter') select(true);
    if (key === 'Escape') select(false);
  };
  let shown;
  const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
  const round = (n, unit) => Math.round(n * unit) / unit;
  const draw = () => {
    const path = source();
    const image = path && images[imageKey(current.kind, path)];
    none.hidden = !!image;
    tools.hidden = !image;
    // 別の画像に替わったら、前の画像に合わせた位置は使えない
    if (shown !== undefined && shown !== path) value = undefined;
    shown = path ?? '';
    if (!image) return;
    if (!picture.src.endsWith(image.src)) picture.src = image.src;
    const whole = placeThumbnail(image);
    zoom.min = Math.floor((100 / Math.max(whole.width, whole.height)) * 100) / 100;
    zoom.value = (value ?? defaultThumbnail).zoom;
    picture.style.cssText = toStyle(placeThumbnail(image, value ?? defaultThumbnail));
  };
  const set = (next) => {
    const rounded = { zoom: round(next.zoom, 100), x: round(clamp(next.x, 0, 100), 10), y: round(clamp(next.y, 0, 100), 10) };
    value = Object.keys(rounded).every((key) => rounded[key] === defaultThumbnail[key]) ? undefined : rounded;
    setDirty(true);
    draw();
  };
  const place = (from) => placeThumbnail(images[imageKey(current.kind, source())], from);
  zoom.oninput = () => {
    // 枠の中央に見えている場所を保つ
    const from = value ?? defaultThumbnail;
    const [old, now] = [place(from), place({ ...from, zoom: Number(zoom.value) })];
    const along = (offset, before, after) => (Math.abs(100 - after) < 0.1 ? 50 : ((50 - ((50 - offset) / before) * after) / (100 - after)) * 100);
    set({ zoom: Number(zoom.value), x: along(old.left, old.width, now.width), y: along(old.top, old.height, now.height) });
  };
  frame.onpointerdown = (event) => {
    if (!tools.classList.contains('selected') || !event.isPrimary) return;
    const from = value ?? defaultThumbnail;
    const start = place(from);
    const box = frame.getBoundingClientRect();
    frame.setPointerCapture(event.pointerId);
    const along = (offset, length, previous) => (Math.abs(100 - length) < 0.1 ? previous : (offset / (100 - length)) * 100);
    frame.onpointermove = (now) => set({
      zoom: from.zoom,
      x: along(start.left + ((now.clientX - event.clientX) / box.width) * 100, start.width, from.x),
      y: along(start.top + ((now.clientY - event.clientY) / box.height) * 100, start.height, from.y),
    });
    frame.onpointerup = frame.onpointercancel = () => (frame.onpointermove = null);
  };
  return { value: () => (source() ? value : undefined), draw, node: el('fieldset', {}, el('span', { textContent: '一覧のカードでの見え方' }), none, tools) };
}

/* 記事ごとの入力欄。並びは、サイトのページに出る順 */

function build(kind, data, body) {
  placeFormat = () => {};
  $('#format').replaceChildren();
  const nodes = [];
  const values = {};
  const add = (key, field) => {
    if (key) values[key] = field.value;
    nodes.push(field.node);
    return field;
  };
  let getBody = () => body;
  if (kind === 'about') {
    // HomeとAboutは同じデータの別の部分なので、出していない側はそのまま残す
    if (section === 'home') {
      add('icon', imageField('アイコン（丸く切り抜き）', data.icon, { reset: '標準の画像に戻す', fallback: () => 'avatar' }));
      add('tagline', textField('名前の下の一言', data.tagline, { required: true }));
    } else {
      add('header', imageField('ヘッダー画像（横5：縦2。共有カードにも使う）', data.header, { reset: '標準の画像に戻す', fallback: () => 'header' }));
      getBody = add('', bodyField('紹介文', body, () => {})).value;
      add('tools', listField('使用ツール', data.tools?.map((name) => ({ name })), pair(['name', (value) => cellField('ツールの名前', value)])));
      const tools = values.tools;
      values.tools = () => tools().map(({ name }) => name);
      add('links', listField('リンク', data.links, pair(
        ['label', (value) => cellField('名前', value, { required: true })],
        ['color', (value) => colorField('色', value)],
        ['url', (value) => cellField('URL', value, { type: 'url', placeholder: 'https://' })])));
    }
  } else if (kind === 'characters') {
    let icon;
    const image = add('image', imageField('大きな画像', data.image, { reset: '外してアイコンを使う', fallback: () => (icon ? icon.value() : data.icon) }));
    add('name', textField('名前', data.name, { required: true }));
    add('description', textField('短い紹介文', data.description, { rows: 3 }));
    add('profile', listField('プロフィール', data.profile, pair(['name', (value) => cellField('項目名', value, { required: true })], ['value', (value) => cellField('内容', value)])));
    getBody = add('', bodyField('設定文', body, () => {})).value;
    add('gallery', galleryField('ギャラリー', data.gallery));
    add('r18', checkField('R18（ページを開くときに年齢を確認する）', data.r18));
    icon = add('icon', imageField('アイコン', data.icon, { changed: () => image.draw() }));
    add('home', checkField('Homeにアイコンを載せる', data.home !== false));
    add('color', colorField('色', data.color));
    const order = add('order', textField('並び順', data.order, { type: 'number', required: true }));
    values.order = () => (order.value() === '' ? undefined : Number(order.value()));
  } else {
    add('title', textField('タイトル', data.title, { required: true }));
    if (kind === 'works') {
      const select = el('select', {}, ...state.categories.map((name) => new Option(name)));
      select.value = data.category;
      add('category', { value: () => select.value, node: el('label', {}, '種類', select) });
    }
    add('date', textField('日付', data.date, { type: 'date', required: true }));
    const r18 = add('r18', checkField('R18', data.r18));
    const tags = add('tags', textField('タグ（「、」か空白で区切る）', data.tags?.join('、')));
    values.tags = () => [...new Set(tags.value().split(/[、,\s]+/).filter(Boolean))];
    let thumbnail;
    // 表紙は、この記事の画像（ブログは汎用背景も）からだけ選ぶ。ほかの記事の画像は出さない
    let text;
    const now = () => (text ? text.value() : body);
    const automatic = () => firstImage(now()) ?? (r18.value() ? 'default-r18' : 'default');
    const choices = () => [
      ...(kind === 'blog' ? [['自動', '', automatic()]] : []),
      ...bodyImages(now()).map((path, i) => [`本文 ${i + 1}`, path]),
      ...(kind === 'blog' ? [['標準', 'default'], ['R18用', 'default-r18']] : []),
    ];
    const cover = add('cover', imageField('表紙', data.cover, { changed: () => thumbnail?.draw(), choices, ...(kind === 'blog' ? { fallback: automatic } : { reset: '表紙を外す' }) }));
    r18.node.addEventListener('change', () => cover.draw());
    text = add('', bodyField('本文', body, () => {
      cover.draw();
      thumbnail?.draw();
    }));
    getBody = text.value;
    if (kind === 'blog') {
      thumbnail = add('thumbnail', thumbnailField(data.thumbnail, () => cover.value() ?? firstImage(text.value())));
      thumbnail.draw();
    } else add('description', textField('共有したときの説明文', data.description, { rows: 2 }));
  }
  form.replaceChildren(...nodes);
  return () => ({ data: { ...data, ...Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value()])) }, body: getBody() });
}

/* 書きかけは、この端末の中にも残す。スマホがタブを閉じても続きから書ける */
const keepKey = () => `editing:${current.kind}/${current.id}`;
const forget = () => current && localStorage.removeItem(keepKey());
let keepTimer;
function setDirty(value) {
  dirty = value;
  clearTimeout(keepTimer);
  if (value) keepTimer = setTimeout(keep, 500);
  drawState();
}
function keep() {
  clearTimeout(keepTimer);
  if (dirty && current) localStorage.setItem(keepKey(), JSON.stringify({ hash: current.hash, ...read() }));
}
addEventListener('visibilitychange', () => document.hidden && keep());
form.addEventListener('input', () => setDirty(true));
form.onsubmit = (event) => event.preventDefault();

async function open(kind, id) {
  current = await call('entry', { query: { kind, id } });
  if (kind !== 'about') section = kind;
  else if (section !== 'home') section = 'about';
  setHash(kind === 'about' ? `#${section}` : `#${kind}/${id}`, kind !== 'about' && !$('#listing').hidden);
  setDirty(false);
  read = build(kind, current.data, current.body);
  show(kind === 'about' ? 'page' : 'entry');
  drawState();
  $('#editor').scrollTop = 0;
  previewList = false;
  if (wide.matches && keepsPreview()) showPreview();
  const kept = JSON.parse(localStorage.getItem(keepKey()) ?? 'null');
  if (!kept) return;
  document.body.inert = false;
  const old = kept.hash !== current.hash ? '（そのあと、別の保存がありました）' : '';
  if (await ask(`保存していない書きかけがあります${old}。続きから書きますか？`, '続きから書く', '捨てる')) {
    read = build(kind, kept.data, kept.body);
    setDirty(true);
  } else forget();
}
function drawState() {
  if (!current) return;
  $('#heading').textContent = current.data.title ?? current.data.name ?? sectionName();
  $('#live').textContent = liveNames[current.live] + (dirty ? '・保存していない変更あり' : '');
  $('#save').disabled = !dirty;
  $('#publish').disabled = !dirty && current.live === 'live';
  $('#unpublish').hidden = current.live === 'draft' || current.kind === 'about';
  $('#delete').hidden = !['blog', 'works'].includes(current.kind);
}

async function save(publish = false) {
  if (!form.reportValidity()) throw new Error('入力していない項目があります。');
  const { data, body } = read();
  const { html, toc } = render(current.kind, body, images);
  const { kind, id, hash } = current;
  current = await post('entry', { kind, id, hash, data, body, html, toc, publish });
  forget();
  setDirty(false);
  if (wide.matches && previewBox.open) showPreview();
}
$('#save').onclick = () => run(async () => {
  await save();
  say('保存しました（サイトにはまだ出ません）。');
}, '保存しています…');
$('#publish').onclick = async () => {
  if (!(await ask('この内容をサイトに公開しますか？', '公開する'))) return;
  run(async () => {
    await save(true);
    say('公開しました。');
  }, '公開しています…');
};
$('#unpublish').onclick = async () => {
  if (!(await ask('サイトから外して、下書きに戻しますか？ 内容は残り、いつでも公開し直せます。', '非公開にする'))) return;
  run(async () => {
    current = await post('unpublish', { kind: current.kind, id: current.id });
    drawState();
    say('非公開にしました（下書きに戻りました）。');
  });
};
$('#delete').onclick = async () => {
  const { kind, id, hash, data } = current;
  if (!(await ask(`「${data.title}」を削除しますか？ 文章と、ここでだけ使っている画像が消え、元に戻せません。残しておきたいときは、非公開（下書き）にしてください。`, '削除する'))) return;
  run(async () => {
    const { images: gone, failed } = await post('delete', { kind, id, hash });
    for (const key of gone) delete images[key];
    forget();
    setDirty(false);
    await go(kind);
    say(failed ? `削除しました。画像${failed}枚は消せずに残りました。` : '削除しました。', !!failed);
  }, '削除しています…');
};

/* プレビューとバックアップ */

// 広い画面では編集欄の右に出したままにし、狭い画面では全体に重ねて出す
// 中で移動すると履歴に残り、端末の「戻る」がずれるので、移動するときは iframe ごと作り直す
function loadFrame(url) {
  const next = el('iframe', { title: 'プレビュー', ...(url && { src: url }) });
  frame.replaceWith(next);
  frame = next;
}
function hidePreview() {
  previewBox.close();
  loadFrame();
}
function showPreview() {
  if (!previewBox.open) wide.matches ? (previewBox.open = true) : previewBox.showModal();
  $('#preview').hidden = wide.matches;
  const query = section === 'home' ? '?home' : previewList ? '?list' : '';
  const url = `/preview/${current.kind}/${current.id}/${query}`;
  const { pathname, search } = frame.contentWindow.location;
  // 同じページなら、見ていた位置を保って読み直す
  if (pathname + search === url) frame.contentWindow.location.reload();
  else loadFrame(url);
  $('#preview-list').hidden = current.kind === 'about';
  $('#preview-list').textContent = previewList ? 'このページ' : '一覧での見え方';
  fitPreview();
}
// 広い画面のプレビューは、PCの幅（1280px）を縮めて見せるか、スマホの幅で見せる
function fitPreview() {
  const phone = localStorage.getItem('preview-width') === 'phone';
  $('#preview-width').textContent = phone ? 'PCの幅で見る' : 'スマホの幅で見る';
  const { clientWidth, clientHeight } = $('#screen');
  if (!wide.matches || !clientWidth) return (frame.style.cssText = '');
  const scale = Math.min(1, clientWidth / 1280);
  // 390px は、スクロールバーの分を足した幅
  frame.style.cssText = phone
    ? 'width: 390px; max-width: 100%; margin: auto'
    : `width: ${clientWidth / scale}px; height: ${clientHeight / scale}px; transform: scale(${scale}); transform-origin: 0 0`;
}
new ResizeObserver(fitPreview).observe($('#screen'));
$('#preview-width').onclick = () => {
  localStorage.setItem('preview-width', localStorage.getItem('preview-width') === 'phone' ? 'pc' : 'phone');
  fitPreview();
};
// 非公開と削除は、広い画面では上のバー、狭い画面では「⋯」のメニューの先頭に置く
const placeTools = () => (wide.matches ? $('#bar').append($('#entry-tools')) : $('#menu').prepend($('#entry-tools')));
placeTools();
wide.onchange = () => {
  if ($('#menu').matches(':popover-open')) $('#menu').hidePopover();
  placeTools();
  placeFormat();
  hidePreview();
  $('#preview').hidden = false;
  if (current && wide.matches && keepsPreview()) showPreview();
};
$('#preview').onclick = () => run(async () => {
  if (dirty) await save();
  previewList = false;
  if (wide.matches) localStorage.removeItem('preview');
  showPreview();
}, '準備しています…');
$('#preview-list').onclick = () => ((previewList = !previewList), showPreview());
$('#preview-close').onclick = () => {
  if (wide.matches) localStorage.setItem('preview', 'off');
  hidePreview();
  $('#preview').hidden = false;
};
previewBox.oncancel = () => loadFrame();
addEventListener('keydown', (event) => {
  if (!(event.ctrlKey || event.metaKey) || event.key !== 's') return;
  event.preventDefault();
  if (current && dirty && !document.querySelector('dialog:modal')) $('#save').click();
});

$('#backup').onclick = () => run(async () => {
  const [entries, all] = await Promise.all([call('export'), call('images')]);
  const encoder = new TextEncoder();
  const items = entries.map((entry) => ({ name: entry.kind === 'about' ? 'content/about.md' : `content/${entry.kind}/${entry.id}.md`, bytes: encoder.encode(toMarkdown(entry)) }));
  for (const [key, image] of Object.entries(all)) {
    const response = await fetch(image.src);
    if (!response.ok) throw new Error(`画像 ${key} を読めなかったので、バックアップを中止しました。`);
    items.push({ name: `content/${key.replace('/', '/images/')}`, bytes: new Uint8Array(await response.arrayBuffer()) });
  }
  const link = el('a', { href: URL.createObjectURL(zip(items)), download: `zheneha-${new Date().toLocaleDateString('sv')}.zip` });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  say(`${entries.length}件の文章と${Object.keys(all).length}枚の画像を保存しました。`);
}, 'まとめています…');

// キーボードが出ても画面の広さが変わらない端末（iPhone）では、見えている範囲に合わせて縮める
function fitKeyboard() {
  const { height, offsetTop, scale } = visualViewport;
  const covered = !wide.matches && scale === 1 && innerHeight - height > 100;
  $('#app').style.cssText = covered ? `height: ${height}px; translate: 0 ${offsetTop}px` : '';
}
visualViewport.addEventListener('resize', fitKeyboard);
visualViewport.addEventListener('scroll', fitKeyboard);

run(start, '');
