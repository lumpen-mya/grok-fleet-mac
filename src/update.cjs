// New versions, from the page this app is downloaded at. Once a day it looks whether there is one; it is fetched and put in only when the person asks.
// The list (releases.json) is read here first. Fetching is macOS Squirrel's work, through Electron: it takes only a file with the size and SHA-256 in the list, holding an app signed by the same developer as this one.
const fs = require('node:fs'), DAY = 24 * 60 * 60_000, LATE = 20 * 60_000;
const parts = v => (/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(v) ? v.split('.').map(Number) : null);
const newer = (a, b) => { const [x, y] = [parts(a), parts(b)]; if (!x || !y) return false; const i = x.findIndex((n, k) => n !== y[k]); return i >= 0 && x[i] > y[i]; };
// The newest version in the list, or an error when the list is not what it should be.
function newest(text, feed) {
  if (text.length > 64_000) throw new Error('too long'); const list = JSON.parse(text), to = list.releases?.find(r => r.version === list.currentRelease)?.updateTo;
  if (!parts(list.currentRelease) || to?.version !== list.currentRelease || !/^[0-9a-f]{64}$/.test(to.sha256) || !(to.size > 0) || new URL(to.url).origin !== new URL(feed).origin) throw new Error('not a list of versions');
  return { version: to.version, notes: String(to.notes ?? '').slice(0, 600) };
}
function updates({ version, feed, file, get, squirrel, found = () => {}, changed = () => {}, now = Date.now, late = LATE }) {
  let next = null, step = null, told = false, fetching = null, saved = {}; try { saved = JSON.parse(fs.readFileSync(file, 'utf8')) ?? {}; } catch {}
  const state = () => ({ version, next, step }), keep = more => { saved = { ...saved, ...more }; try { fs.writeFileSync(file, JSON.stringify(saved)); } catch {} };
  async function look() {
    if (step) return state(); let n; try { n = newest(await get(feed), feed); } catch { throw new Error('새 버전이 있는지 확인하지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요.'); }
    keep({ at: now() }); next = newer(n.version, version) ? n : null; changed(); return state();
  }
  async function daily() { // quiet: when it fails, the next hour tries again
    if (step || Math.abs(now() - (saved.at ?? 0)) < DAY) return;
    try { await look(); } catch { return; }
    if (next && saved.told !== next.version) { keep({ told: next.version }); found(next); }
  }
  const take = () => (fetching ??= new Promise((ok, no) => {
    if (step === 'ready') return ok(state()); if (!next) return no(new Error('새로 받을 버전이 없어요.'));
    const on = { 'update-downloaded': () => end('ready'), 'update-not-available': () => end(null, 'nothing new'), error: e => end(null, e) }, clock = setTimeout(() => end(null, 'late'), late);
    const end = (s, e) => { clearTimeout(clock); for (const [k, f] of Object.entries(on)) squirrel.removeListener(k, f); step = s; changed(); e ? no(new Error('새 버전을 받지 못했어요. 다시 누르거나 다운로드 페이지에서 받아 주세요.')) : ok(state()); };
    for (const [k, f] of Object.entries(on)) squirrel.on(k, f);
    step = 'fetching'; changed(); try { if (!told) { squirrel.setFeedURL({ url: feed, serverType: 'json' }); told = true; } squirrel.checkForUpdates(); } catch (e) { on.error(e); }
  }).finally(() => { fetching = null; }));
  return { state, look, daily, take, apply: () => { if (step !== 'ready') throw new Error('먼저 새 버전을 받아 주세요.'); squirrel.quitAndInstall(); } };
}
module.exports = { updates, newest, newer };
