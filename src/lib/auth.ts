// パスキー（WebAuthn）でのログイン。登録済みの端末だけが管理画面を使える
import { env } from 'cloudflare:workers';
import { createTables, db } from './db';
import { randomSlug, UserError } from './entry.mjs';

const cookie = '__Host-session';
const sessionDays = 30;
const encoder = new TextEncoder();

const toBytes = (text: string) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const toText = (bytes: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes as ArrayBuffer))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const sha256 = async (data: string | Uint8Array) => new Uint8Array(await crypto.subtle.digest('SHA-256', typeof data === 'string' ? encoder.encode(data) : data));
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && crypto.subtle.timingSafeEqual(a, b);

// workers.dev では「アカウントの名前.workers.dev」で登録し、試作用と本番の Worker で同じパスキーを使えるようにする
export const rpId = (host: string) => (host.endsWith('.workers.dev') ? host.split('.').slice(-3).join('.') : host);

// 合い言葉（チャレンジ・ログイン中の印）はハッシュだけを保存する
async function issue(use: string, seconds: number, token = toText(crypto.getRandomValues(new Uint8Array(32)))) {
  const now = Math.floor(Date.now() / 1000);
  await db.batch([
    db.prepare(`DELETE FROM tokens WHERE expires_at < ?`).bind(now),
    db.prepare(`INSERT INTO tokens VALUES (?, ?, ?)`).bind(toText(await sha256(token)), use, now + seconds),
  ]);
  return token;
}
const exists = async (use: string, token: string) =>
  !!(await db
    .prepare(`SELECT 1 FROM tokens WHERE hash = ? AND use = ? AND expires_at >= ?`)
    .bind(toText(await sha256(token)), use, Math.floor(Date.now() / 1000))
    .first());
// 1回使ったら消す
async function consume(use: string, token: string) {
  const { meta } = await db
    .prepare(`DELETE FROM tokens WHERE hash = ? AND use = ? AND expires_at >= ?`)
    .bind(toText(await sha256(token)), use, Math.floor(Date.now() / 1000))
    .run();
  return meta.changes === 1;
}

const readCookie = (request: Request, name = cookie) =>
  request.headers.get('Cookie')?.split('; ').find((part) => part.startsWith(`${name}=`))?.slice(name.length + 1);

export async function isSignedIn(request: Request) {
  const token = readCookie(request);
  return !!token && exists('session', token);
}

// 管理画面の入口は /admin/<ADMIN_KEY>/。一度開いた端末には印を付け、次からは /admin/ で開ける。印のない相手には404を返す
const entryCookie = '__Host-entry';
const adminKey = () => (env as any).ADMIN_KEY as string | undefined;
export const entryPath = () => (adminKey() ? `/admin/${adminKey()}/` : '/admin/');
export const isEntry = async (path: string) => !!adminKey() && same(await sha256(path), await sha256(entryPath()));
const entryMark = async () => toText(await sha256(`entry:${adminKey()}`));
// リンクを別のアプリから開いても届くよう Lax にする
export const entryHeader = async () => `${entryCookie}=${await entryMark()}; Path=/; Max-Age=${400 * 86400}; Secure; HttpOnly; SameSite=Lax`;
export const hasEntry = async (request: Request) =>
  !adminKey() || same(await sha256(readCookie(request, entryCookie) ?? ''), await sha256(await entryMark()));

async function startSession() {
  const age = sessionDays * 86400;
  return `${cookie}=${await issue('session', age)}; Path=/; Max-Age=${age}; Secure; HttpOnly; SameSite=Strict`;
}
export async function endSession(request: Request) {
  await consume('session', readCookie(request) ?? '');
  return `${cookie}=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Strict`;
}

const countKeys = async () => (await db.prepare(`SELECT COUNT(*) AS n FROM credentials`).first<{ n: number }>())!.n;

/** 別の端末を登録するための、10分だけ使えるコード。新しく出すと、前のコードは使えなくなる */
export async function invite() {
  await db.prepare(`DELETE FROM tokens WHERE use = 'invite'`).run();
  return { code: await issue('invite', 600, randomSlug(8)), path: entryPath() };
}

// 最初の1台は .secrets の登録用のコードで、2台目からは登録済みの端末で出したコードで登録する
async function mayRegister(input: unknown) {
  const code = typeof input === 'string' ? input.trim().toLowerCase() : '';
  const expected = (env as any).SETUP_CODE as string | undefined;
  if (code && expected && expected.length >= 16 && same(await sha256(code), await sha256(expected))) {
    await createTables();
    if ((await countKeys()) === 0) return;
    throw new UserError('このコードは、最初の1台だけに使えます。登録済みの端末の「別の端末を追加」で出したコードを入力してください。');
  }
  if (code && (await exists('invite', code).catch(() => false))) return code;
  throw new UserError('コードが違うか、時間が切れています。');
}

export async function registerOptions(request: Request, { code }: any) {
  await mayRegister(code);
  const { results } = await db.prepare(`SELECT id FROM credentials`).all<{ id: string }>();
  return { challenge: await issue('register', 300), rpId: rpId(new URL(request.url).hostname), exclude: results.map(({ id }) => id) };
}

async function checkClient(request: Request, type: string, use: string, clientData: Uint8Array) {
  const client = JSON.parse(new TextDecoder().decode(clientData));
  if (client.type !== type || client.origin !== new URL(request.url).origin || client.crossOrigin) throw new UserError('ログインの確認に失敗しました。');
  if (!(await consume(use, String(client.challenge)))) throw new UserError('時間が切れました。もう一度試してください。');
}

// 端末側の本人確認（指紋・顔・PIN）まで済んでいることを求める
async function checkAuthenticator(request: Request, data: Uint8Array) {
  if (data.length < 37 || !same(data.slice(0, 32), await sha256(rpId(new URL(request.url).hostname)))) throw new UserError('このサイトのパスキーではありません。');
  if ((data[32] & 5) !== 5) throw new UserError('指紋・顔・PINでの確認が必要です。');
  return new DataView(data.buffer, data.byteOffset).getUint32(33);
}

const algorithms: Record<number, any> = {
  [-7]: { name: 'ECDSA', namedCurve: 'P-256', hash: 'SHA-256' },
  [-257]: { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
};

export async function register(request: Request, input: any) {
  const invited = await mayRegister(input.code);
  await checkClient(request, 'webauthn.create', 'register', toBytes(input.clientData));
  const data = toBytes(input.authenticatorData);
  const count = await checkAuthenticator(request, data);
  const length = data.length > 55 ? new DataView(data.buffer).getUint16(53) : 0;
  if (!(data[32] & 64) || toText(data.slice(55, 55 + length)) !== input.id) throw new UserError('パスキーを読み取れませんでした。');
  if (!algorithms[input.alg]) throw new UserError('この種類のパスキーには対応していません。');
  await crypto.subtle.importKey('spki', toBytes(input.publicKey), algorithms[input.alg], false, ['verify']);
  if (invited && !(await consume('invite', invited))) throw new UserError('このコードは使用済みです。新しいコードを出してください。');
  await db.prepare(`INSERT INTO credentials VALUES (?, ?, ?, ?, ?)`).bind(input.id, input.publicKey, input.alg, count, Date.now()).run();
  return startSession();
}

export const loginOptions = async (request: Request) => ({ challenge: await issue('login', 300), rpId: rpId(new URL(request.url).hostname) });

// WebAuthnの署名（DER形式）を、Web Cryptoが読める64バイトに直す
function toRaw(der: Uint8Array) {
  const raw = new Uint8Array(64);
  let at = 2;
  for (const end of [32, 64]) {
    if (der[at] !== 2) throw new UserError('署名を読み取れませんでした。');
    const length = der[at + 1];
    const value = der.slice(at + 2, at + 2 + length);
    const number = value.length > 32 ? value.slice(-32) : value;
    raw.set(number, end - number.length);
    at += 2 + length;
  }
  return raw;
}

export async function login(request: Request, input: any) {
  const key = await db.prepare(`SELECT public_key, alg, count FROM credentials WHERE id = ?`).bind(String(input.id)).first<any>();
  if (!key) throw new UserError('登録されていないパスキーです。');
  const clientData = toBytes(input.clientData);
  await checkClient(request, 'webauthn.get', 'login', clientData);
  const data = toBytes(input.authenticatorData);
  const count = await checkAuthenticator(request, data);
  const signed = new Uint8Array([...data, ...(await sha256(clientData))]);
  const algorithm = algorithms[key.alg];
  const publicKey = await crypto.subtle.importKey('spki', toBytes(key.public_key), algorithm, false, ['verify']);
  const signature = toBytes(input.signature);
  if (!(await crypto.subtle.verify(algorithm, publicKey, key.alg === -7 ? toRaw(signature) : signature, signed))) throw new UserError('ログインの確認に失敗しました。');
  // 回数を数える端末で前より減っていたら、複製されたパスキーの疑いがある
  if ((count || key.count) && count <= key.count) throw new UserError('ログインの確認に失敗しました。');
  await db.prepare(`UPDATE credentials SET count = ? WHERE id = ?`).bind(count, String(input.id)).run();
  return startSession();
}
