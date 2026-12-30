// Takes the Grok sign-in the person already has in Chrome into the app's own Grok screen. The values go from the helper into the
// screen's cookie jar and nowhere else: not to the page, a log or a file.
const { execFile } = require('node:child_process'), fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
const HOME = path.join(os.homedir(), 'Library/Application Support/Google/Chrome');
const SAY = {
  NO_CHROME: '이 Mac에서 크롬을 찾지 못했어요.', NO_LOGIN: '크롬이 그록에 로그인되어 있지 않아요. 크롬에서 cursor.com에 로그인하고 다시 눌러 주세요.',
  NO_ACCESS: 'macOS가 크롬 데이터를 막고 있어요. 시스템 설정의 ‘파일 및 폴더’에서 Grok Fleet 아래의 크롬을 켜고 다시 눌러 주세요.',
  NOT_PICKED: '허용하지 않아서 가져오지 못했어요. 다시 누르고, 창이 뜨면 ‘이 폴더 허용’을 눌러 주세요.', OTHER_FOLDER: '다른 폴더를 고르셨어요. 다시 누르고, 폴더는 바꾸지 말고 ‘이 폴더 허용’을 눌러 주세요.',
  KEYCHAIN_DENIED: '허용하지 않아서 가져오지 못했어요. 다시 누르고 Mac 암호를 입력한 다음 ‘허용’을 눌러 주세요.', UNREADABLE: '크롬 로그인을 읽지 못했어요. 여기서 직접 로그인해 주세요.',
};
const say = code => Object.assign(new Error(SAY[code]), { code });
// Copies only the cookie files, still encrypted, to a folder of our own: Chrome may be writing to them.
async function copyOut(root, to) {
  let names; try { names = await fs.readdir(root); } catch (e) { throw say(e.code === 'ENOENT' ? 'NO_CHROME' : 'NO_ACCESS'); }
  for (const p of names.filter(n => n === 'Default' || /^Profile \d+$/.test(n))) for (const dir of ['Network', '.']) {
    const from = path.join(root, p, dir, 'Cookies'), into = path.join(to, p);
    try { await fs.mkdir(into, { recursive: true }); await fs.copyFile(from, path.join(into, 'Cookies')); } catch (e) { if (e.code === 'ENOENT') continue; throw say('NO_ACCESS'); }
    for (const x of ['-wal', '-journal']) await fs.copyFile(from + x, path.join(into, 'Cookies' + x)).catch(() => {});
    break;
  }
}
async function fromChrome(helper, { root = HOME, env = {} } = {}) {
  const room = await fs.mkdtemp(path.join(os.tmpdir(), 'grok-fleet-')); // only this user can open it
  try { await copyOut(root, room); return await ask(helper, room, env); } finally { await fs.rm(room, { recursive: true, force: true }); }
}
function ask(helper, room, env) {
  return new Promise((ok, no) => execFile(helper, [room], { encoding: 'utf8', maxBuffer: 8 << 20, timeout: 180_000, env: { HOME: process.env.HOME, TMPDIR: process.env.TMPDIR ?? '/tmp', ...env } }, (e, out, err) => {
    if (e) return no(new Error(SAY[String(err).trim().split('\n').at(-1)] ?? '크롬에서 가져오지 못했어요. 여기서 직접 로그인해 주세요.')); // never e.message: it could carry output
    try { ok(JSON.parse(out)); } catch { no(new Error(SAY.UNREADABLE)); }
  }));
}
async function putIn(jar, list) {
  let n = 0;
  for (const c of list) {
    const bare = c.host.replace(/^\./, '');
    try {
      await jar.set({ url: `${c.secure ? 'https' : 'http'}://${bare}${c.path}`, name: c.name, value: c.value, path: c.path, secure: c.secure, httpOnly: c.httpOnly, sameSite: { 0: 'no_restriction', 1: 'lax', 2: 'strict' }[c.sameSite] ?? 'unspecified', ...(c.host.startsWith('.') && { domain: c.host }), ...(c.expires && { expirationDate: c.expires }) });
      n++;
    } catch {} // one the browser does not take back is left out
  }
  await jar.flushStore(); return n;
}
// With a good sign-in Grok still passes through its sign-in site and comes back by itself; only when it stays there does the person have to sign in.
async function landed({ out, busy, wait = ms => new Promise(r => setTimeout(r, ms)), step = 250, home = 1500, stay = 6000, end = 30_000 }) {
  await wait(step); let there = 0, away = 0;
  for (let t = 0; t < end; t += step) {
    if (busy()) there = away = 0; else if (out()) { away += step; there = 0; } else { there += step; away = 0; }
    if (there >= home) return true; if (away >= stay) return false;
    await wait(step);
  }
  return !out();
}
module.exports = { fromChrome, putIn, landed, HOME, say };
