// New versions, from the page this app is downloaded at. Once a day it looks whether there is one, fetches it by itself and puts it in when nobody notices: when the app is quit, or at rest.
// The list (releases.json) is read here first. Fetching is macOS Squirrel's work, through Electron: it takes only a file with the size and SHA-256 in the list, holding an app signed by the same developer as this one.
// Squirrel.Mac hands a fetched version to a program of its own (ShipIt) at once. That one waits for this app to be gone, puts the new one in and leaves it closed; only quitAndInstall() makes it open the app again.
const fs = require('node:fs'), HOUR = 60 * 60_000, DAY = 24 * HOUR, START = 6 * HOUR, LATE = 20 * 60_000, SOON = 10 * 60_000, IDLE = 10 * 60, FETCHES = 3, PUTS = 2;
const parts = v => (/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(v) ? v.split('.').map(Number) : null);
const newer = (a, b) => { const [x, y] = [parts(a), parts(b)]; if (!x || !y) return false; const i = x.findIndex((n, k) => n !== y[k]); return i >= 0 && x[i] > y[i]; };
const WHY = '이 버전은 더 이상 쓸 수 없어요.', plain = v => [...(typeof v === 'string' ? v : '').replace(/\p{Cc}+/gu, ' ').trim()].slice(0, 300).join('');
// The newest version in the list, or an error when the list is not what it should be.
function newest(text, feed) {
  if (text.length > 64_000) throw new Error('too long'); const list = JSON.parse(text), to = list.releases?.find(r => r.version === list.currentRelease)?.updateTo;
  if (!parts(list.currentRelease) || to?.version !== list.currentRelease || !/^[0-9a-f]{64}$/.test(to.sha256) || !(to.size > 0) || new URL(to.url).origin !== new URL(feed).origin) throw new Error('not a list of versions');
  return { version: to.version, notes: String(to.notes ?? '').slice(0, 600) };
}
// The lowest version still allowed. One above the newest is taken for a mistake: nobody could get out of it.
function lowest(text) { const { minimum: m, currentRelease } = JSON.parse(text), v = m?.version; return typeof v === 'string' && parts(v) && !newer(v, currentRelease) ? { version: v, why: plain(m.why) } : null; }
// Nobody is at the app and nothing goes on in it. Each of these alone holds a restart back.
const atRest = f => !f.focused && f.idle >= IDLE && !f.asked && !f.work && !f.signing && !f.calls && f.called >= SOON && !f.windows && !f.typed && !f.leaving;
const load = file => { try { const s = JSON.parse(fs.readFileSync(file, 'utf8')); return s && typeof s === 'object' && !Array.isArray(s) ? s : {}; } catch { return {}; } };
// What the app left for its next start when it opened itself again: used once, and only shortly after.
function cameBack(file, now = Date.now()) {
  const { back, ...rest } = load(file); if (!back) return null; try { fs.writeFileSync(file, JSON.stringify(rest)); } catch { return null; }
  return now - back.at >= 0 && now - back.at < SOON ? { closed: back.closed === true, low: back.low === true, show: Array.isArray(back.show) ? back.show : [] } : null;
}
// can: may it be put in where the app is; rest: is the app at rest; note: what to come back to; bye: the app is about to go (or not after all); hold: keep a fetched version from being put in while the computer shuts down.
function updates({ version, feed, file, get, squirrel, found = () => {}, changed = () => {}, now = Date.now, late = LATE, can = () => true, online = () => true, rest = async () => false, note = () => ({}), bye = () => {}, hold = () => {} }) {
  let step = null, told = false, fetching = null, looking = null, busy = false, failed = null, going = null, first = true, saved = load(file);
  const keep = more => { saved = { ...saved, ...more }; try { fs.writeFileSync(file, JSON.stringify(saved)); return true; } catch { return false; } };
  let next = typeof saved.next?.version === 'string' && newer(saved.next.version, version) ? { version: saved.next.version, notes: String(saved.next.notes ?? '') } : null; // known before the app was closed
  if (saved.put && !newer(saved.put.version, version)) keep({ put: null, tries: null, did: saved.put.self ? { version, notes: saved.put.version === version ? String(saved.put.notes ?? '') : '' } : null });
  const stop = () => { const m = saved.minimum; return typeof m?.version === 'string' && newer(m.version, version) ? { version: m.version, why: plain(m.why) || WHY } : null; };
  // The newest version in the list at the last look that worked, and when that was. A file from 0.1.15 does not name it: then it is the one that waited, or this one. The app may be newer than that by now.
  const looked = () => { if (!Number.isFinite(saved.at)) return null; const v = [saved.newest, saved.next?.version, version].find(v => typeof v === 'string' && parts(v)); return { version: newer(version, v) ? version : v, at: saved.at }; };
  const state = () => ({ version, next, step, looked: looked(), looking: busy, stop: stop(), failed, going: Boolean(going), told: Boolean(next) && saved.told === next.version, did: saved.did?.version === version ? saved.did : null });
  // How often this version was tried by itself, over restarts.
  const tries = k => (saved.tries?.version === next?.version ? Number(saved.tries?.[k]) || 0 : 0), again = (k, more) => keep({ tries: { version: next.version, fetch: tries('fetch'), put: tries('put'), [k]: tries(k) + 1 }, ...more });
  const spent = () => tries('fetch') >= FETCHES || tries('put') >= PUTS;
  const check = () => (looking ??= (async () => {
    let n, low; busy = true; changed(); try { const text = await get(feed); n = newest(text, feed); low = lowest(text); } catch { busy = false; changed(); throw new Error('새 버전이 있는지 확인하지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요.'); }
    busy = false; if (!step) next = newer(n.version, version) ? n : null; keep({ at: now(), minimum: low, next, newest: n.version }); changed(); if (stop()) auto(); return state();
  })().finally(() => { looking = null; }));
  async function daily() { // asked every hour. Quiet: when the look fails, the next hour tries again. A stopped app looks every time, so it is let in again soon
    if (stop() || Math.abs(now() - (saved.at ?? 0)) >= (first ? START : DAY)) try { await check(); } catch { return; }
    first = false; auto();
  }
  function auto() {
    if (!next || step || going) return; if (!can() || spent()) return giveUp(); if (!online()) return; // without a line it is not the version's fault
    take().catch(() => { again('fetch'); if (spent()) giveUp(); });
  }
  function giveUp() { // from here on it is the person's, who is told once; the page of a stopped app says it by itself
    if (stop()) { if (spent()) failed ??= '새 버전으로 바꾸지 못했어요. 다시 시도하거나 다운로드 페이지에서 받아 주세요.'; return changed(); }
    if (saved.told !== next.version) { keep({ told: next.version }); changed(); found(next); }
  }
  const take = () => (fetching ??= new Promise((ok, no) => {
    if (step === 'ready') return ok(state()); if (!next) return no(new Error('새로 받을 버전이 없어요.'));
    const on = { 'update-downloaded': () => end('ready'), 'update-not-available': () => end(null, 'nothing new'), error: e => end(null, e) }, clock = setTimeout(() => end(null, 'late'), late);
    const end = (s, e) => { clearTimeout(clock); for (const [k, f] of Object.entries(on)) squirrel.removeListener(k, f); step = s; failed = e ? '새 버전을 받지 못했어요. 다시 누르거나 다운로드 페이지에서 받아 주세요.' : null; changed(); e ? no(new Error(failed)) : ok(state()); };
    for (const [k, f] of Object.entries(on)) squirrel.on(k, f);
    step = 'fetching'; failed = null; changed(); try { if (!told) { squirrel.setFeedURL({ url: feed, serverType: 'json' }); told = true; } squirrel.checkForUpdates(); } catch (e) { on.error(e); }
  }).finally(() => { fetching = null; }));
  function restart() {
    going = setTimeout(slipped, 30_000); going.unref?.(); failed = null; bye(true); changed();
    try { squirrel.quitAndInstall(); } catch (e) { slipped(); step = null; changed(); throw e; }
  }
  function slipped() { if (!going) return; clearTimeout(going); going = null; bye(false); failed = '새 버전으로 바꾸지 못했어요. 다시 누르거나 다운로드 페이지에서 받아 주세요.'; changed(); } // the app is still here
  function apply() { if (step !== 'ready') throw new Error('먼저 새 버전을 받아 주세요.'); if (going) return; keep({ put: null, back: null }); restart(); }
  const self = () => ({ version: next.version, notes: next.notes, self: true });
  async function idle() { // asked every minute
    if (step !== 'ready' || going) return; if (spent()) return giveUp(); if (!await rest() || step !== 'ready' || going) return;
    if (again('put', { put: self(), back: { at: now(), ...note() } })) try { restart(); } catch {} // not without having written it down, or it could go round for ever
  }
  function quit({ leaving = false } = {}) { // the app goes because the person closed it. While the computer shuts down nothing is put in: it could be cut off halfway
    if (step !== 'ready' || going) return; if (leaving) return hold(); if (spent()) return;
    if (again('put', { put: self(), back: null })) try { squirrel.installOnQuit?.(); } catch {} // a Mac's Squirrel does it without being asked
  }
  return { state, look: check, daily, take, apply, idle, quit, slipped, seen: () => { keep({ did: null }); changed(); } };
}
module.exports = { updates, newest, newer, lowest, atRest, cameBack };
