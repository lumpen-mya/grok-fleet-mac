const { app, autoUpdater, BrowserWindow, WebContentsView, Menu, Notification, Tray, dialog, ipcMain, nativeImage, nativeTheme, net, powerMonitor, protocol, safeStorage, screen, session, shell, utilityProcess } = require('electron');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { pathToFileURL } = require('node:url');
const { keyStore } = require('./key.cjs'), { toJob } = require('./job.cjs'), { fromChrome, putIn, landed, HOME, say } = require('./chrome.cjs'), { remote, listen } = require('./remote.cjs'), { find, passingPlace, how: started, CMD } = require('./find.cjs'), { updates, atRest, cameBack } = require('./update.cjs'), { bar, again: reopens, wanted: wantsBar, MAC } = require('./bar.cjs'), { execFile, execFileSync, spawn } = require('node:child_process');

const WIN = process.platform === 'win32', PC = WIN ? 'PC' : 'Mac';
const QA = !app.isPackaged && process.env.GROK_FLEET_QA === '1'; // tests: the window stays hidden and nothing is opened outside
const ROOT = process.env.GROK_FLEET_HOME || path.join(os.homedir(), '.grok-fleet'), WEB = (process.env.GROK_FLEET_QA === '1' && !app.isPackaged && process.env.FLEET_TEST_WEB) || 'https://cursor.com/agents';
const read = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const NAME = /^[a-z0-9][a-z0-9-]{0,40}$/, MACHINE = /^bc-[0-9a-f-]{36}$/;
const { soft } = require('./words.cjs'), { stars } = require('./star.cjs');
const LINKS = { key: 'https://grok.com/dashboard/api-keys', plans: 'https://grok.com/pricing', agents: WEB, claude: 'https://claude.com/product/claude-code', site: 'https://fleet.lumpen.fyi/', star: 'https://github.com/lumpen-mya/grok-fleet-mac' };
const FEED = app.isPackaged ? `${LINKS.site}${WIN ? 'releases-win.json' : 'releases.json'}` : QA && process.env.FLEET_TEST_FEED;

protocol.registerSchemesAsPrivileged([{ scheme: 'fleet', privileges: { standard: true, secure: true } }]);
const alone = app.requestSingleInstanceLock(); if (!alone) app.quit();
const versions = () => path.join(app.getPath('userData'), 'update.json'), back = alone && !process.argv.includes('--self-test') ? cameBack(versions()) : null; // opened again by itself, with a new version
const barFile = () => path.join(app.getPath('userData'), 'headless.json'), bare = alone && !process.argv.includes('--self-test') && wantsBar(barFile()), pretend = QA && process.env.FLEET_TEST_BAR ? require(process.env.FLEET_TEST_BAR) : null;
// An app of the `accessory` kind has no Dock icon and is not brought to the front. One that runs without a window is of this kind for as long as none is open. So is one that Squirrel opened, which macOS would bring to the front; it is an ordinary one again as soon as its window is there.
let backstage = Boolean(back) && !WIN && !QA || bare, kind = 'regular';
const reopened = reopens({ active: () => app.isActive(), open: () => { if (!win && !quitting) summon(); } });
const dress = k => { if (WIN || k === kind) return; kind = k; reopened.quiet(); pretend ? pretend.kind(k) : app.setActivationPolicy(k); };
const stage = () => dress(backstage || (headless.on && !BrowserWindow.getAllWindows().some(w => w.out)) ? 'accessory' : 'regular'), onStage = () => { backstage = false; stage(); };
const headless = bar({ file: barFile(), on: bare, Tray: pretend?.Tray ?? Tray, picture: f => (pretend ? f : nativeImage.createFromPath(f)), menu: m => (pretend ? m : Menu.buildFromTemplate(m)), look: () => ({ stopped, working: working(), small: small.on || !lacking() }), soon: () => push().catch(() => {}),
  act: { open: () => bring(), small: () => bringSmall(), compose: () => bring({ compose: true }), settings: () => bring({ settings: true }), update: () => bring({ settings: true, update: true }), off: () => setHeadless(false).catch(e => dialog.showErrorBox('바꾸지 못했어요', e.message)), quit: () => app.quit() } });
if (backstage) dress('accessory');

let fresh = null, unlisten = null, win = null, key = null, who = null, watcher = null, sent = '', last = null, quitting = false;
const views = new Map(); // machine id -> its Grok screen
const runs = new Map(), wrong = new Map(), tries = new Map(), later = new Map(); // job name -> its helper, what stopped it, how often it was picked up again, when that happens next
const MINUTE = Number(QA && process.env.GROK_FLEET_MINUTE_MS) || 60_000;

// ---------- helpers ----------
const fork = () => utilityProcess.fork(path.join(__dirname, 'worker.mjs'), [], { serviceName: 'Grok Fleet Helper', stdio: 'ignore' });
const start = (w, k = who) => ({ base: k.base ?? (app.isPackaged ? undefined : process.env.GROK_BUILD_BASE_URL), key: k.key, root: ROOT, ...w });
function watch(k = who) {
  const p = fork(), waiting = new Map(); let n = 0, dead = false;
  p.postMessage(start({ role: 'watch' }, k));
  p.on('message', m => { const w = waiting.get(m.id); if (!w) return; waiting.delete(m.id); m.error ? w.no(Object.assign(new Error(m.error.message), { status: m.error.status })) : w.ok(m.value); });
  p.on('exit', () => { dead = true; for (const w of waiting.values()) w.no(new Error('잠깐 문제가 생겼어요. 다시 시도해 주세요.')); waiting.clear(); });
  return { ask: (op, arg) => new Promise((ok, no) => { if (dead) return no(new Error('잠깐 문제가 생겼어요. 다시 시도해 주세요.')); waiting.set(++n, { ok, no }); p.postMessage({ id: n, op, arg }); }), stop: () => p.kill(), get dead() { return dead; } };
}
const ask = (op, arg) => { if (!who?.source) throw new Error('먼저 키를 넣어 주세요.'); if (!watcher || watcher.dead) watcher = watch(); return watcher.ask(op, arg); };

async function connect() {
  watcher?.stop(); watcher = null; who = await key.open(); last = null; sent = '';
  if (who.source && !stopped) pickUp();
  await push();
}
const refused = e => e.status === 401 || e.status === 403;

// ---------- jobs ----------
const jobFile = name => path.join(ROOT, name, 'job.json');
function run(name, more = {}) {
  if (runs.has(name) || stopped) return;
  const p = fork(), began = Date.now(); let end = null; p.on('spawn', () => { p.was = p.pid; });
  quiet(name); runs.set(name, p); wrong.delete(name); if (headless.on) tick(); // the next look may be a minute away
  p.postMessage(start({ role: 'run', file: jobFile(name), ...more }));
  p.on('message', m => { end = m; });
  p.on('exit', () => {
    letGo(name, p.was); runs.delete(name); if (quitting) return;
    if (end?.done) { tries.delete(name); finished(name); } else if (end !== 'stopped') {
      const e = end?.error; wrong.set(name, e?.message ? soft(e.message) : '일을 지켜보던 프로그램이 꺼졌어요.');
      const n = (Date.now() - began > 5 * MINUTE ? 0 : tries.get(name) ?? 0) + 1; tries.set(name, n);
      // The cloud goes on by itself, so it is looked at again after a while: for as long as it takes when Grok or the line is down, three times when it is something else.
      if (e?.passing || (!e?.status && n <= 3)) again(name, Math.min(n, 10) * MINUTE); else tell('일을 이어받지 못했어요', `${wanted(name)}\n${wrong.get(name)}`);
    }
    push();
  });
  p.stopNow = () => new Promise(done => { end = 'stopped'; p.once('exit', done); p.kill(); });
  for (const ms of [400, 900, 1600, 3000]) setTimeout(() => push().catch(() => {}), ms); // its record appears a moment later, more so on a busy Mac
}
const quiet = name => { clearTimeout(later.get(name)); later.delete(name); };
function again(name, ms) { quiet(name); later.set(name, setTimeout(() => { later.delete(name); if (wrong.has(name) && who?.source) run(name); }, ms)); }
// A helper that was cut off (on Windows, every one that is stopped) leaves its lock behind; another program could get its number later.
const letGo = (name, pid) => { const f = path.join(ROOT, name, 'lock'); try { if (pid && fs.readFileSync(f, 'utf8') === String(pid)) fs.rmSync(f); } catch {} };
const alive = pid => { try { process.kill(pid, 0); return pid > 0; } catch (e) { return e.code === 'EPERM'; } };
function unfinished(name) {
  const s = read(path.join(ROOT, name, 'state.json')); let pid = 0; try { pid = Number(fs.readFileSync(path.join(ROOT, name, 'lock'), 'utf8')); } catch {}
  return Boolean(s?.shards?.some(x => ['running', 'pending'].includes(x.status))) && !alive(pid);
}
function pickUp() { // jobs that were on when the app was closed: the machines kept working, so only the looking starts again
  let names = []; try { names = fs.readdirSync(ROOT).filter(n => NAME.test(n) && fs.existsSync(jobFile(n))); } catch {}
  for (const n of names) if (unfinished(n) || unsent(n)) run(n);
}
// Closed so soon after 「시작」 that nothing was written about it yet. One from days ago is left alone: nobody expects it to start now.
const unsent = n => !fs.existsSync(path.join(ROOT, n, 'state.json')) && Date.now() - fs.statSync(jobFile(n)).mtimeMs < 24 * 60 * 60_000;
const wanted = name => String(read(path.join(ROOT, name, 'state.json'))?.about?.ask ?? name).split('\n')[0].slice(0, 60);
function tell(title, body) {
  if (win?.isFocused() || QA || !Notification.isSupported()) return;
  const n = new Notification({ title, body }); n.on('click', () => { if (headless.on) summon(); else if (win) win.show(); else open(); }); n.show();
}
let star = null;
function finished(name) {
  const s = read(path.join(ROOT, name, 'state.json')); if (!s) return;
  const bad = s.shards.filter(x => x.status !== 'done').length; if (!bad) star?.worked(); tell(bad ? `${s.shards.length}개 중 ${bad}개를 끝내지 못했어요` : '시킨 일이 끝났어요', wanted(name));
}

// ---------- what the page shows ----------
// The order the person dragged them into. It is kept apart from the list itself, whose own order gives the numbers: mac 3 stays mac 3 wherever it is put.
const orderFile = () => path.join(app.getPath('userData'), 'order.json');
const inOrder = list => { const ids = read(orderFile()), at = m => { const i = Array.isArray(ids) ? ids.indexOf(m.id) : -1; return i < 0 ? Infinity : i; }; return [...list].sort((a, b) => { const [x, y] = [at(a), at(b)]; return x === y ? 0 : x - y; }); };
async function look() {
  if (who?.source && !stopped) try { last = await ask('state'); } catch (e) { last = { ...(last ?? { machines: [], jobs: [] }), error: e.message, key: !refused(e) }; }
  return shape();
}
function shape() { // what is known already, as the page takes it
  const update = fresh?.state() ?? null; if (stopped) return { source: null, update }; if (!who?.source || !last) return { source: null, broken: Boolean(who?.broken), update };
  const jobs = last.jobs.map(j => ({ ...j, pieces: j.pieces.map(p => p.note ? { ...p, note: soft(p.note) } : p), mine: fs.existsSync(jobFile(j.name)), working: j.working || runs.has(j.name), on: j.working || runs.has(j.name) ? read(jobFile(j.name))?.machines ?? [] : [], wrong: wrong.get(j.name) ?? null, next: later.has(j.name) }));
  const shown = read(shownFile()); return { source: who.source, home: !(QA && process.env.FLEET_TEST_START === 'list'), shown: Array.isArray(shown) ? shown : [], headless: MAC ? headless.on : undefined, update, star: Boolean(star?.due() && (QA || win?.isFocused())), machines: inOrder(last.machines).map(m => m.last?.wrong ? { ...m, last: { ...m.last, text: soft(m.last.text) } } : m).map(m => (small.on ? news(m) : m)), jobs: small.on ? jobs.map(j => (j.working ? { ...j, given: givenAt(j) } : j)) : jobs, limit: last.limit ?? null, refused: last.key === false, error: last.key === false ? null : last.error && '그록에서 기기 상태를 가져오지 못했어요. 잠시 뒤에 다시 확인할게요.' };
}
// How many machines are at work: what the cloud said last, and what this app's own jobs say by now.
function working() {
  const on = new Set((who?.source && last?.machines || []).filter(m => m.now?.working || ['RUNNING', 'CREATING', 'WAITING_FOR_BACKGROUND_WORK'].includes(m.status)).map(m => m.id));
  for (const n of runs.keys()) for (const x of read(path.join(ROOT, n, 'state.json'))?.shards ?? []) if (x.status === 'running' && x.machine) on.add(x.machine); return on.size;
}
let looking = null;
async function push() {
  const s = stopped ? shape() : await (looking ??= look().finally(() => { looking = null; })), text = JSON.stringify(s);
  if (small.on && who && !stopped && (!s.source || s.refused || (!s.machines.length && !last.error))) { if (win) toBig(); else { small.on = false; keepSmall(); } return s; } // nothing to show small without a key or a machine
  choices(); headless.draw(); if (text !== sent && win && !win.isDestroyed()) { sent = text; win.webContents.send('state', s); }
  return s;
}
let clock = null;
function tick() { clearTimeout(clock); clock = setTimeout(async () => { if (headless.on || (win && !win.isDestroyed() && (win.isVisible() || QA) && !win.isMinimized())) await push().catch(() => {}); tick(); }, runs.size || (headless.on && working()) || last?.machines?.some(m => m.status === 'RUNNING') ? 5000 : headless.on && !win ? 60_000 : 20_000); clock.unref?.(); }

// ---------- the machine's own screen ----------
// A real browser view, apart from the app: its own sign-in, no access to the app, and nothing granted to it.
function webSession() {
  const s = session.fromPartition('persist:grok'); if (s.ready) return s; s.ready = true;
  s.setPermissionRequestHandler((_, what, done) => done(['clipboard-sanitized-write', 'fullscreen'].includes(what)));
  s.setPermissionCheckHandler((_, what) => ['clipboard-sanitized-write', 'fullscreen'].includes(what));
  return s;
}
const https = u => { try { const { protocol, hostname } = new URL(u); return protocol === 'https:' || (QA && ['localhost', '127.0.0.1'].includes(hostname)); } catch { return false; } };
const outside = u => { if (https(u) && !QA) shell.openExternal(u); };
function guard(wc) {
  wc.on('will-navigate', e => { if (!https(e.url)) e.preventDefault(); });
  wc.setWindowOpenHandler(({ url, disposition }) => {
    if (!https(url)) return { action: 'deny' };
    if (disposition === 'new-window') return { action: 'allow', overrideBrowserWindowOptions: { width: 520, height: 700, parent: win, show: !QA, webPreferences: { session: webSession(), sandbox: true, contextIsolation: true, nodeIntegration: false } } }; // a sign-in window
    if (new URL(url).hostname === 'cursor.com') wc.loadURL(url).catch(() => {}); else outside(url);
    return { action: 'deny' };
  });
  wc.on('did-create-window', w => guard(w.webContents));
}
// Signed in means the page asked for is the one shown: without a sign-in Grok sends every page to its sign-in site.
const signedOut = v => { try { const h = new URL(v.webContents.getURL()).hostname; return h !== '' && h !== new URL(WEB).hostname; } catch { return false; } };
const helper = () => (app.isPackaged ? path.join(process.resourcesPath, 'chrome-login') : path.join(__dirname, '../build/native', QA ? 'chrome-login-test' : 'chrome-login'));
// macOS shuts other apps' data without asking. Choosing the folder in macOS's own window is how the person opens it to this app.
async function openedByHand(root) {
  const { canceled, filePaths: [p] } = QA ? { filePaths: [process.env.FLEET_TEST_PICK ?? root] } : await dialog.showOpenDialog(win, { properties: ['openDirectory', 'showHiddenFiles'], defaultPath: root, buttonLabel: '이 폴더 허용', message: '크롬에서 그록 로그인을 가져오려면 이 폴더를 열어야 해요. 폴더를 바꾸지 말고 ‘이 폴더 허용’을 눌러 주세요.' });
  if (QA && process.env.FLEET_TEST_OPENS) fs.chmodSync(root, 0o755);
  if (canceled || !p) throw say('NOT_PICKED'); if (p !== root && !root.startsWith(p + '/')) throw say('OTHER_FOLDER');
}
async function readChrome() {
  const from = QA ? { root: process.env.FLEET_TEST_CHROME, env: { FLEET_TEST_PASSWORD: process.env.FLEET_TEST_PASSWORD } } : { root: HOME };
  try { return await fromChrome(helper(), from); } catch (e) { if (e.code !== 'NO_ACCESS') throw e; }
  await openedByHand(from.root); return fromChrome(helper(), from);
}
async function chromeLogin() {
  const n = await putIn(webSession().cookies, await readChrome());
  if (!n) throw new Error('크롬 로그인을 읽지 못했어요. 여기서 직접 로그인해 주세요.');
  const on = [...views.values()].filter(v => v.shown); for (const v of views.values()) v.webContents.loadURL(v.wanted).catch(() => {});
  if (!on.length) return true;
  const good = await landed({ out: () => on.some(signedOut), busy: () => on.some(v => v.webContents.isLoading()) });
  for (const [m, v] of views) tellView(m, v); if (!good) throw new Error('크롬 로그인을 가져왔는데 그록에서 다시 로그인하라고 해요. 여기서 한 번만 로그인해 주세요.');
  return true;
}
const tellView = (m, v, more = {}) => { if (win && views.get(m) === v && !v.webContents.isDestroyed()) win.webContents.send('view', { id: m, loading: v.webContents.isLoading(), signedOut: signedOut(v), ...more }); };
const MOST = 6; // screens at once
const shownFile = () => path.join(app.getPath('userData'), 'shown.json'); // the machines the person had side by side, for the next start
function openViews(list, how) {
  const want = [...new Set(Array.isArray(list) ? list : [])].slice(0, MOST).map(m => (m === 'agents' ? m : id(m))); side = want;
  for (const m of want.filter(m => !views.has(m))) {
    const v = new WebContentsView({ webPreferences: { session: webSession(), sandbox: true, contextIsolation: true, nodeIntegration: false } }), wc = v.webContents;
    v.setBackgroundColor(nativeTheme.shouldUseDarkColors ? '#0d0e19' : '#ffffff'); guard(wc); v.setVisible(false);
    for (const e of ['did-start-loading', 'did-stop-loading', 'did-navigate', 'did-navigate-in-page']) wc.on(e, () => tellView(m, v));
    wc.on('did-fail-load', (_, code, __, ___, main) => { if (main && code !== -3) tellView(m, v, { loading: false, failed: true }); });
    v.wanted = m === 'agents' ? WEB : `${WEB}/${m}`; views.set(m, v); win.contentView.addChildView(v); wc.loadURL(v.wanted).catch(() => {});
  }
  for (const [m, v] of views) if (!want.includes(m) && views.size > MOST) { win.contentView.removeChildView(v); v.webContents.close(); views.delete(m); } // a few stay open behind, so they come back at once
  for (const m of want) { const v = views.get(m); if (!v.webContents.isLoading() && signedOut(v)) v.webContents.loadURL(v.wanted).catch(() => {}); tellView(m, v); }
  if (how?.keep && want.length > 1 && !want.includes('agents')) fs.writeFileSync(shownFile(), JSON.stringify(want));
  if (want.length === 1 && !how?.type) views.get(want[0]).webContents.focus();
}
let side = []; // the machines on the page now
function closeViews() { side = []; const all = [...views.values()]; views.clear(); for (const v of all) { if (win && !win.isDestroyed()) win.contentView.removeChildView(v); v.webContents.close(); } }
function place(list) {
  const at = new Map((Array.isArray(list) ? list : []).map(b => [b?.id, Object.fromEntries(['x', 'y', 'width', 'height'].map(k => [k, Math.max(0, Math.round(Number(b?.[k]) || 0))]))]));
  for (const [m, v] of views) { const b = at.get(m); v.shown = Boolean(b?.width && b.height); if (v.shown) v.setBounds(b); v.setVisible(v.shown); }
}

// ---------- asked by the page ----------
const id = v => { if (!MACHINE.test(v)) throw new Error('기기 주소가 아니에요.'); return v; }, job = v => { if (!NAME.test(v) || !fs.existsSync(path.join(ROOT, v, 'state.json'))) throw new Error('그런 일을 찾을 수 없어요.'); return v; };
const sure = async (message, detail, button, forGood) => ((QA ? process.env.FLEET_TEST_SURE !== 'no' : (await dialog.showMessageBox(win, { type: forGood ? 'warning' : 'question', message, detail, buttons: [button, '취소'], defaultId: forGood ? 1 : 0, cancelId: 1 })).response === 0) && !stopped); // what cannot be undone is not what Return does
const change = async f => { const list = await ask('saved'); await ask('remember', f(list)); return push(); };
const halt = async n => { await runs.get(n)?.stopNow(); quiet(n); wrong.delete(n); await ask('cancel', n); await push(); };
// Tells Claude Code or Codex about this app, with their own command. Only when the person presses the button.
const mcpPath = () => path.join(...(app.isPackaged ? [process.resourcesPath] : [__dirname, '../build/native']), WIN ? 'grok-fleet-mcp.exe' : 'grok-fleet-mcp');
const withPath = PATH => ({ ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toUpperCase() !== 'PATH')), PATH }); // Windows calls it Path
async function joinAi(which) {
  const how = { claude: ['Claude Code', ['mcp', 'add', '--scope', 'user', 'grok-fleet', '--', mcpPath()]], codex: ['Codex', ['mcp', 'add', 'grok-fleet', '--', mcpPath()]] }; if (!Object.hasOwn(how, which)) throw new Error('연결할 수 없는 AI예요.');
  if (app.isPackaged && passingPlace(app.getPath('exe'))) throw new Error('먼저 앱을 응용 프로그램 폴더로 옮겨 주세요. 지금 위치에서 연결하면 디스크 이미지를 빼는 순간 끊겨요.');
  const [name, args] = how[which], at = await find(which, QA ? { env: { PATH: process.env.FLEET_TEST_PATH ?? '/nonexistent' }, home: process.env.FLEET_TEST_HOME ?? '/nonexistent', shell: process.env.FLEET_TEST_SHELL ?? '/usr/bin/false', first: [] } : {});
  if (!at) throw new Error(`이 ${PC}에서 ${name}를 찾지 못했어요.`);
  const go = a => new Promise(done => { const [f, list, more] = started(at.bin, a); execFile(f, list, { ...more, env: withPath(at.PATH), timeout: 30_000, windowsHide: true }, e => done(!e)); });
  await go(['mcp', 'remove', ...(which === 'claude' ? ['--scope', 'user'] : []), 'grok-fleet']); if (!await go(args)) throw new Error(`${name}에 연결하지 못했어요. ${name}를 업데이트하고 다시 눌러 주세요.`);
  return name;
}
// Windows lends no hidden terminal to read the token from, so Claude's own sign-in opens in a window the person sees and copies from.
async function claudeWindow() {
  const at = await find('claude'); if (!at) throw new Error('NO_CLAUDE'); signing = Date.now(); if (QA) return null;
  const env = withPath(at.PATH); for (const k of ['GROK_BUILD_API_KEY', 'GROK_BUILD_BASE_URL']) delete env[k];
  spawn(CMD, ['/d', '/s', '/c', `"start "Claude" cmd.exe /d /k ""${at.bin}" setup-token""`], { env, windowsVerbatimArguments: true, windowsHide: true, stdio: 'ignore' }).on('error', () => {}).unref(); return null;
}
// Opened from the disk image it came in: it would be gone when the image is closed.
async function settleIn() {
  if (!app.isPackaged || !passingPlace(app.getPath('exe'))) return false;
  const { response } = await dialog.showMessageBox({ type: 'question', message: 'Grok Fleet를 응용 프로그램 폴더로 옮길까요?', detail: '지금은 다운로드한 디스크 이미지에서 열려 있어요. 옮겨 두면 다음에도 쉽게 찾을 수 있고, 연결한 Claude Code와 Codex도 끊기지 않아요.', buttons: ['옮기고 다시 열기', '나중에'], defaultId: 0, cancelId: 1 });
  if (response !== 0) return false;
  try { return app.moveToApplicationsFolder(); } catch { dialog.showErrorBox('옮기지 못했어요', 'Finder에서 Grok Fleet를 응용 프로그램 폴더로 끌어다 놓고 다시 열어 주세요.'); return false; }
}
async function showFor(ids) { // asked by another AI: the window comes up to date where it is, not in front
  if (small.on) return toBig({ behind: true, then: { show: ids, quiet: true } });
  if (!win) { open(); await new Promise(r => win.webContents.once('did-finish-load', r)); await new Promise(r => setTimeout(r, 800)); }
  win.webContents.send('view', { show: ids });
}
const OPS = {
  start: async () => {
    const carry = { ...draft, folded: small.folded, then: after }; after = null; if (!small.on) draft = blank(); // handed over once
    return { ...(sent ? JSON.parse(sent) : await push()), myaHas: who?.source ? undefined : await key.myaHas(), carry };
  },
  small: d => toSmall(d), big: go => toBig({ then: go?.job ? { job: job(go.job) } : go?.machine ? { show: [id(go.machine)] } : null }),
  keep: d => { draft = { ...draft, ...written(d) }; },
  size: b => { const n = k => { const v = b?.[k]; if (!Number.isFinite(v) || v < 40 || v > 20_000) throw new Error('창 크기가 아니에요.'); return Math.ceil(v); }, [width, height] = [n('width'), n('height')]; if (small.on) { fit(width, height); appear(win); } },
  fold: yes => { small.folded = yes === true; keepSmall(); if (small.on && !WIN) { win.setWindowButtonVisibility(!small.folded); if (!small.folded) win.setWindowButtonPosition(LIGHTS); } }, // shown again, macOS has put the three buttons in its own place
  seen: async m => { id(m); for (const j of last?.jobs ?? []) j.pieces.forEach((p, i) => { if (p.machine === m && ENDED.includes(p.status)) known.add(`${j.name}/${i}`); }); await push(); },
  asked: n => { const j = read(jobFile(job(n))); return String(j?.prompt ?? j?.command ?? read(path.join(ROOT, n, 'state.json'))?.about?.ask ?? ''); }, // the state keeps only its beginning
  setKey: async raw => {
    const v = String(raw ?? '').replace(/\s/g, ''); if (!/^[\x21-\x7e]{10,4096}$/.test(v)) throw new Error('키가 아닌 것 같아요. 다시 확인해 주세요.');
    const w = watch({ key: v }); // tried before it is kept
    try { await w.ask('check'); } catch (e) { throw new Error(refused(e) ? '키가 맞지 않아요. ‘Grok Build key’로 만든 키인지 확인해 주세요.' : `연결되지 않아서 저장하지 않았어요. ${e.message}`); } finally { w.stop(); }
    await key.save(v); await connect();
  },
  useMya: async () => { if (!await key.myaHas()) throw new Error('Mya에서 ‘Grok Build’ 키를 찾지 못했어요.'); key.useMya(); await connect(); await ask('check'); },
  forgetKey: async () => { if (who?.source === 'file') throw new Error('터미널에서 넣은 키예요. ~/.grok-fleet/key 파일을 지우면 없어져요.'); if (!await sure('지금 키를 이 앱에서 뺄까요?', `${who?.source === 'mya' ? 'Mya에 저장한 키는 그대로 있어요.' : '지운 키는 다시 볼 수 없어서, 새로 만들거나 다시 붙여넣어야 해요.'}${runs.size ? ' 일하는 중인 기기는 하던 일을 계속하지만, 새 키를 넣기 전까지는 답을 받을 수 없어요.' : ''}`, '키 빼기')) return; for (const p of [...runs.values()]) await p.stopNow(); key.forget(); await connect(); },
  web: () => ask('web'),
  choose: list => change(have => [...have, ...(Array.isArray(list) ? list : []).filter(m => !have.some(h => h.id === m.id))]),
  rename: (m, label) => { id(m); return change(have => have.map(h => (h.id === m ? { id: m, label } : h))); },
  order: async list => { if (!Array.isArray(list) || list.length > 200) throw new Error('순서를 저장하지 못했어요.'); fs.writeFileSync(orderFile(), JSON.stringify([...new Set(list.map(id))])); await push(); },
  remove: async m => { id(m); if (await sure('이 기기를 목록에서 뺄까요?', '그록에서는 지워지지 않아요. 언제든 다시 추가할 수 있어요.', '목록에서 빼기')) await change(have => have.filter(h => h.id !== m)); },
  erase: async list => { // on Grok itself, which has no way back
    const ids = [...new Set((Array.isArray(list) ? list : []).map(id))].slice(0, 50); if (!ids.length) throw new Error('지울 기기를 하나 이상 골라 주세요.');
    const found = await ask('about', ids), called = m => last?.machines.find(x => x.id === m.id)?.name ?? (m.name || '이름 없는 기기'), at = [...runs.keys()].flatMap(n => read(jobFile(n))?.machines ?? []), used = found.filter(m => at.includes(m.id));
    if (used.length) throw new Error(`${used.map(called).join(', ')}에 시킨 일이 아직 끝나지 않았어요. 끝나거나 멈춘 다음에 지워 주세요.`);
    const names = found.map(m => `· ${called(m)}${['RUNNING', 'CREATING', 'WAITING_FOR_BACKGROUND_WORK'].includes(m.status) ? ' (지금 일하는 중)' : ''}`).join('\n');
    if (!await sure(ids.length > 1 ? `기기 ${ids.length}대를 그록에서 영구히 지울까요?` : '이 기기를 그록에서 영구히 지울까요?', `${names}\n\n기기에 있던 파일과 그록 대화가 모두 없어지고, 되돌릴 수 없어요. 이 앱에 받아 둔 답은 남아요.`, '영구히 지우기', true)) return null;
    const done = [], left = []; for (const m of found) try { if (m.status !== 'GONE') await ask('erase', m.id); done.push(m.id); } catch (e) { left.push(`${called(m)}: ${e.message}`); }
    if (done.length) await change(have => have.filter(h => !done.includes(h.id))); return { gone: done.length, left: left.length ? `${left.length}대는 지우지 못했어요. ${left.join(' ')}` : null };
  },
  run: async form => {
    const j = toJob(form, await ask('saved')), first = j.name; for (let n = 2; fs.existsSync(path.join(ROOT, j.name)); n++) j.name = `${first}-${n}`; // two in the same second
    const dir = path.join(ROOT, j.name); fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(jobFile(j.name), JSON.stringify(j, null, 1), { mode: 0o600, flag: 'wx' });
    try { await ask('plan', jobFile(j.name)); if (stopped) throw new Error(OLD); } catch (e) { fs.rmSync(dir, { recursive: true, force: true }); throw new Error(e.message.replace(/^job\.json: /, '')); }
    run(j.name); return j.name;
  },
  runEach: async form => { // the same words to every machine picked, one job each
    const names = [], list = await ask('saved'), on = [...new Set(Array.isArray(form?.machines) ? form.machines : [])].slice(0, 50); if (!on.length) toJob(form, list); for (const m of on) toJob({ ...form, machines: [m] }, list); // all are checked before the first is sent
    for (const m of on) names.push(await OPS.run({ ...form, machines: [m] })); return names;
  },
  setLimit: async n => { await ask('setLimit', Number(n)); await push(); }, // work already waiting sees it the next time it looks
  cancel: async n => { job(n); if (await sure('이 일을 멈출까요?', '이미 끝난 답은 남고, 하던 일과 남은 일만 멈춰요.', '멈추기')) await halt(n); },
  joinAi,
  retry: async n => { job(n); if (!fs.existsSync(jobFile(n))) throw new Error('터미널에서 시킨 일이에요. 터미널에서 다시 실행해 주세요.'); await ask('retry', n); tries.delete(n); redone.set(n, Date.now()); run(n); },
  resume: async n => { job(n); tries.delete(n); run(n); },
  trash: async n => { job(n); if (runs.has(n)) throw new Error('일하는 중에는 지울 수 없어요. 먼저 멈춰 주세요.'); if (await sure('이 기록을 휴지통으로 옮길까요?', '시킨 말과 답, 받은 파일이 함께 옮겨져요.', '휴지통으로 옮기기')) { quiet(n); wrong.delete(n); await shell.trashItem(path.join(ROOT, n)); await push(); } },
  answers: n => ask('answers', job(n)),
  reveal: n => { const d = path.join(ROOT, job(n), 'out'); if (!fs.existsSync(d)) throw new Error('아직 받은 파일이 없어요.'); if (!QA) shell.openPath(d); },
  headless: yes => setHeadless(yes === true),
  login: () => (WIN ? claudeWindow() : ask('login')), stopLogin: () => ask('stopLogin'),
  secret: (ai, v) => { if (!['claude', 'gemini'].includes(ai)) throw new Error('넣을 수 없는 값이에요.'); if (ai === 'claude') signing = 0; return ask('secret', [ai, v]); },
  open: openViews, place,
  back: () => { side = []; place([]); win.webContents.focus(); push(); },
  reload: m => { const v = views.get(m); if (v) signedOut(v) ? v.webContents.loadURL(v.wanted).catch(() => {}) : v.webContents.reload(); }, // from the sign-in site, back to the machine
  chromeLogin,
  allowChrome: () => { if (!QA) shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders'); },
  webLogout: async () => { await webSession().clearStorageData(); },
  outside: m => outside(views.get(m)?.webContents.getURL() || WEB),
  starShown: () => star.shown(), starGo: () => { star.over(); outside(LINKS.star); },
  updateLook: () => fresh.look(),
  updateTake: () => { if (app.isPackaged && passingPlace(app.getPath('exe'))) throw new Error('먼저 앱을 응용 프로그램 폴더로 옮겨 주세요. 그다음에 받을 수 있어요.'); return fresh.take(); },
  updateApply: () => fresh.apply(), // the machines go on; their answers are collected when it opens again
  updateState: () => fresh?.state() ?? null, updateSeen: () => fresh.seen(), updatePage: () => outside(LINKS.site),
  link: k => { if (Object.hasOwn(LINKS, k)) outside(LINKS[k]); },
};
const OPEN = ['updateLook', 'updateTake', 'updateApply', 'updateState', 'updateSeen', 'updatePage'], OLD = '먼저 Grok Fleet 앱을 업데이트해 주세요.'; // all that a stopped app still does
let asked = 0;
ipcMain.handle('fleet', async (e, op, ...a) => {
  if (e.sender !== win?.webContents || !e.senderFrame?.url.startsWith('fleet://ui/') || !Object.hasOwn(OPS, op)) return { error: '허용되지 않은 요청이에요.' };
  if (stopped && !OPEN.includes(op)) return { error: OLD };
  asked++; try { return { value: await OPS[op](...a) }; } catch (x) { return { error: soft(x?.message ?? x).slice(0, 400) }; } finally { asked--; } // a value, because Electron would put its own words around a thrown one
});

// ---------- new versions ----------
function watchVersions() {
  if (!FEED) return; let had = false; // a window, before it tried to open itself again
  const squirrel = QA ? require(process.env.FLEET_TEST_SQUIRREL) : WIN ? require('./win-update.cjs').winUpdater({ dir: path.join(app.getPath('userData'), 'update'), fetch: (u, o) => net.fetch(u, o), quit: () => app.quit() }) : autoUpdater;
  squirrel.on('error', () => fresh.slipped()); // one that comes while it is put in; the others are heard where it is fetched
  fresh = updates({ version: (QA && process.env.FLEET_TEST_VERSION) || app.getVersion(), feed: FEED, file: versions(), squirrel, can: fits, online: () => QA || net.isOnline(), rest: resting, hold, changed: () => { gate(); push().catch(() => {}); },
    note: () => ({ closed: !win, low: Boolean(win?.isMinimized()), show: side }), bye: yes => { quitting = yes; if (yes) had = Boolean(win); else if (!win && (had || !headless.on)) open({ behind: true }); },
    get: async url => { const r = await net.fetch(url, { credentials: 'omit', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(10_000) }); if (!r.ok) throw new Error(r.status); return r.text(); }, // nothing about this Mac or the person goes along
    found: n => tell('Grok Fleet 새 버전이 나왔어요', `설정의 ‘업데이트’에서 ${n.version} 버전을 받을 수 있어요.`) });
  gate(); setTimeout(() => fresh.daily(), QA || stopped ? 0 : 10_000).unref?.(); setInterval(() => fresh.daily(), 60 * MINUTE).unref?.(); // looked at every hour, so a Mac that sleeps a lot still gets its one look a day
  setInterval(() => fresh.idle(), MINUTE).unref?.();
}
// Can a new version be put in here without asking for anything? For a folder that is not this person's, Squirrel would ask for an administrator's password.
function fits() {
  if (!app.isPackaged) return !process.env.FLEET_TEST_PLACE; const exe = app.getPath('exe'), at = path.join(exe, '../../..'); if (passingPlace(exe)) return false;
  try { if (!WIN) for (const d of [at, path.dirname(at)]) fs.accessSync(d, fs.constants.W_OK); return true; } catch { return false; }
}
const APP_ID = 'com.lumpenop.grokfleet';
// Squirrel's helper has the fetched version already and starts when this app is gone. It moves the old app away before the new one comes, so it must not be cut off in between: its job is taken back, and the next start fetches again.
function hold() { if (QA) return fs.writeFileSync(`${process.env.FLEET_TEST_LOG}.held`, ''); if (!WIN) try { execFileSync('/bin/launchctl', ['remove', `${APP_ID}.ShipIt`], { timeout: 3000, stdio: 'ignore' }); } catch {} }
let down = 0; const goingDown = () => down > 0 && Date.now() - down < 60 * 60_000; // the computer shuts down or the person logs out. Another app may have stopped that, so it is not believed for ever
// ---------- at rest ----------
let signing = 0; const mcp = { calls: new Set(), at: 0 }; // signing: when Claude's sign-in was opened in a window of its own (Windows), which nothing tells the end of
const TYPED = `[...document.querySelectorAll('input, textarea, [contenteditable]:not([contenteditable=false])')].some(n => (n.tagName !== 'INPUT' || /^(text|search|email|url|tel|password|number)$/.test(n.type)) && !n.readOnly && !n.disabled && n.getClientRects().length > 0 && (n.value ?? n.innerText ?? '').trim() !== '')`;
const now = typed => ({ typed: typed || draft.text.trim() !== '', focused: Boolean(BrowserWindow.getFocusedWindow()) || (!QA && !WIN && app.isActive()), idle: QA ? Number(read(process.env.FLEET_TEST_IDLE)) || 0 : powerMonitor.getSystemIdleTime(), asked: asked > 0, work: runs.size + later.size > 0, signing: Date.now() - signing < 10 * MINUTE, calls: mcp.calls.size, called: (Date.now() - mcp.at) * (60_000 / MINUTE), windows: BrowserWindow.getAllWindows().some(w => w !== win), leaving: goingDown() });
async function resting() {
  if (!atRest(now(false))) return false; let t; const late = new Promise(ok => { t = setTimeout(ok, 3000, [true]); }), frames = [...views.values()].flatMap(v => v.webContents.mainFrame.framesInSubtree); // a page that does not answer may hold something
  const typed = await Promise.race([late, Promise.all([win ? win.webContents.executeJavaScript('inUse()') : false, ...frames.map(f => f.executeJavaScript(TYPED))]).catch(() => [true])]); clearTimeout(t);
  return atRest(now(typed.some(Boolean))); // once more: something may have begun meanwhile
}
// ---------- too old ----------
let stopped = false, halting = null; const tall = () => 300 + 21 * Math.max(0, Math.ceil(fresh.state().stop.why.length / 20) - 2); // the small window, as high as the reason needs
// Below the lowest version allowed: nothing is started, followed or shown any more. The machines go on, and what they did is collected once the app may work again.
function gate() {
  const yes = Boolean(fresh?.state().stop); if (yes === stopped) return; stopped = yes;
  if (yes) {
    for (const end of mcp.calls) end(); place([]); for (const w of BrowserWindow.getAllWindows()) if (w !== win && !leaving.has(w)) w.close(); for (const n of [...later.keys()]) quiet(n); halting = Promise.all([...runs.values()].map(p => p.stopNow()));
    if (win && small.on) { if (!WIN) { win.setWindowButtonVisibility(true); win.setWindowButtonPosition(LIGHTS); } fit(WIDE, tall()); appear(win); }
  } else Promise.resolve(halting).then(() => { if (!stopped && who?.source) pickUp(); push().catch(() => {}); });
  if (offered) choices(); headless.draw();
}

// ---------- window ----------
const boundsFile = () => path.join(app.getPath('userData'), 'window.json');
function where() {
  const b = read(boundsFile()); if (!b) return { width: 1000, height: 760 };
  return onScreen(b) ? b : { width: b.width, height: b.height };
}
const onScreen = b => screen.getAllDisplays().some(({ workArea: w }) => Math.min(b.x + b.width, w.x + w.width) - Math.max(b.x, w.x) >= 64 && b.y >= w.y && b.y <= w.y + w.height - Math.min(64, b.height));
// Windows draws its own three buttons over the strip at the top.
const buttons = () => ({ color: '#00000000', symbolColor: nativeTheme.shouldUseDarkColors ? '#eceefb' : '#17182b', height: 52 });
if (WIN) nativeTheme.on('updated', () => { if (win && !win.isDestroyed() && !small.on) win.setTitleBarOverlay(buttons()); });
const page = () => ({ preload: path.join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: !QA });
let aside = process.argv.includes('--behind'); // only the first window is opened behind by that
const leaving = new Set(); // windows that wait for the next one to be seen, so there is never a moment without any
function open({ behind = false, front = false } = {}) {
  const w = win = small.on ? smallWindow() : bigWindow(); w.behind = behind; w.front = front; if (headless.on) tick();
  w.on('focus', () => { push().catch(() => {}); }); for (const e of ['query-session-end', 'session-end']) w.on(e, () => { down = Date.now(); }); // Windows says it to its windows
  w.on('closed', () => { if (win !== w) return; win = null; closeViews(); sent = ''; }); // one that was replaced has nothing left to clear
  w.webContents.on('will-navigate', e => e.preventDefault()); w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  if (QA && process.env.FLEET_TEST_SEEN) { w.setOpacity(0); w.setFocusable(false); w.setIgnoreMouseEvents(true); w.once('ready-to-show', () => w.showInactive()); } // a window never shown does not lay its views out again; this one cannot be seen or touched
  if (!small.on || stopped) w.once('ready-to-show', () => appear(w)); setTimeout(() => appear(w), small.on ? 1500 : 5000); // the small one is shown when its page has said how big it is
  w.loadURL(`fleet://ui/index.html${small.on ? '?small' : ''}`);
}
function appear(w) {
  if (!w || w.out || w.isDestroyed()) return; w.out = true;
  if (!QA) { if (w.behind) { if (back?.low && aside) w.minimize(); else { w.showInactive(); if (!WIN && (backstage || !app.isActive())) w.blur(); } } else if (w.front) { stage(); w.show(); app.focus({ steal: true }); } else if (WIN) aside ? (small.on ? w.showInactive() : w.minimize()) : w.show(); else app.isActive() ? w.show() : w.showInactive(); } // opened behind another app, it stays behind; showInactive() alone lays it over that app's windows, and blur() puts it below them
  onStage(); aside = false; for (const old of leaving) if (!old.isDestroyed()) old.destroy(); leaving.clear();
}
// Asked for from the menu bar or by starting the app again: in front of everything, which an app without a Dock icon has to ask for.
function summon() {
  if (!win) return open({ front: headless.on }); if (headless.on && !win.out) { win.front = true; return; } if (QA) return;
  if (win.isMinimized()) win.restore(); win.show(); win.focus(); if (headless.on) app.focus({ steal: true });
}
function bring(then = null) { // the usual window, and what it does first
  if (small.on && !stopped) return toBig({ then, front: true }); if (win && then) win.webContents.send('view', then); else if (then) after = then; summon();
}
function bringSmall() { if (small.on) return summon(); if (!win) return toSmall(null, true); if (!QA) app.focus({ steal: true }); win.webContents.send('view', { small: true }); }
async function setHeadless(yes) { // not waiting for the cloud: the switch is there at once
  if (!MAC) throw new Error('Mac에서만 쓸 수 있어요.'); try { headless.set(yes); } catch { throw new Error('바꾼 설정을 저장하지 못했어요. 다시 눌러 주세요.'); }
  stage(); push().catch(() => {});
}
function bigWindow() {
  const w = new BrowserWindow({ ...where(), minWidth: 420, minHeight: 480, show: false, title: 'Grok Fleet', titleBarStyle: 'hidden', ...(WIN ? { titleBarOverlay: buttons() } : { trafficLightPosition: { x: 18, y: 18 } }), backgroundColor: nativeTheme.shouldUseDarkColors ? '#0d0e19' : '#f2f3f8', webPreferences: page() });
  let t; w.keep = () => { clearTimeout(t); if (!w.isDestroyed() && !w.isFullScreen()) fs.writeFileSync(boundsFile(), JSON.stringify(w.getNormalBounds())); }; const soon = () => { clearTimeout(t); t = setTimeout(w.keep, 250); };
  w.on('resize', soon); w.on('moved', soon); return w;
}

// ---------- the small window ----------
// `at` is where the person left it. Its size changes with what it shows, always worked out from there, so it comes back to the same place.
const small = { on: false, folded: false, at: null }, smallFile = () => path.join(app.getPath('userData'), 'small.json'), WIDE = 320, EDGE = 20, LIGHTS = { x: 13, y: 13 }; // in the middle of the 40 px header
const keepSmall = () => fs.writeFileSync(smallFile(), JSON.stringify(small));
function readSmall() { const s = read(smallFile()), b = s?.at; Object.assign(small, { on: s?.on === true, folded: s?.folded === true, at: b && ['x', 'y', 'width', 'height'].every(k => Number.isFinite(b[k])) ? b : null }); if (small.on) known = ended(); }
const ENDED = ['done', 'failed', 'lost'], redone = new Map(); // job name -> when it was given again
let known = new Set(); // answers that were there when it went small, or were opened since: `job/piece`
const ended = () => { let names = []; try { names = fs.readdirSync(ROOT).filter(n => NAME.test(n)); } catch {} return new Set(names.flatMap(n => (read(path.join(ROOT, n, 'state.json'))?.shards ?? []).flatMap((x, i) => (ENDED.includes(x.status) ? [`${n}/${i}`] : [])))); };
function news(m) {
  for (const j of last.jobs) j.pieces.forEach((p, i) => { if (!ENDED.includes(p.status)) known.delete(`${j.name}/${i}`); }); // given again: its next answer is a new one
  const piece = m.last ? last.jobs.find(j => j.name === m.last.job)?.pieces.findLastIndex(p => p.machine === m.id && ENDED.includes(p.status)) ?? -1 : -1; return { ...m, piece, unread: piece >= 0 && !known.has(`${m.last.job}/${piece}`) };
}
const givenAt = j => { try { return Math.max(redone.get(j.name) ?? 0, fs.statSync(path.join(ROOT, j.name)).birthtimeMs); } catch { return j.at; } }; // its folder is made when it is given
// What is typed goes along from one window to the other. It is kept in memory only.
const blank = () => ({ ai: 'grok', text: '', to: [], pick: null, aim: null }); let draft = blank(), after = null; // after: what the next page does first
const written = d => ({ ...(['grok', 'claude', 'codex', 'command'].includes(d?.ai) && { ai: d.ai }), ...(typeof d?.text === 'string' && { text: d.text.slice(0, 100_000) }), ...(Array.isArray(d?.to) && { to: d.to.filter(m => MACHINE.test(m)).slice(0, 50) }), ...Object.fromEntries(['pick', 'aim'].filter(k => d?.[k] === null || MACHINE.test(d?.[k])).map(k => [k, d[k]])) });
const lacking = () => (!who?.source || last?.key === false ? '먼저 키를 넣어 주세요.' : !last?.machines.length ? '쓸 기기를 먼저 골라 주세요.' : null);
function toSmall(d, front = false) {
  if (small.on) return; const no = lacking(); if (no) throw new Error(no);
  draft = { ...blank(), ...written(d) }; known = ended(); swap(true, { front });
}
function toBig({ then = null, behind = false, front = false } = {}) { if (!small.on) return; if (draft.text && draft.aim) draft.to = [draft.aim]; after = then; swap(false, { behind, front }); } // words meant for one machine do not become words for all
function swap(on, how) { // the new window first: Windows ends the app when there is none
  const old = win; closeViews(); old?.keep?.(); small.on = on; if (on && !(small.at && onScreen(small.at))) small.at = corner(old); keepSmall();
  if (old) leaving.add(old); sent = last ? JSON.stringify(shape()) : ''; open(how); choices();
}
function corner(big) { const b = big?.getBounds() ?? read(boundsFile()), { workArea: a } = b?.width && Number.isFinite(b.x) ? screen.getDisplayMatching(b) : screen.getPrimaryDisplay(), height = 200; return { x: a.x + a.width - EDGE - WIDE, y: a.y + a.height - EDGE - height, width: WIDE, height }; }
// The edge nearer to the screen's edge stays where it is, and nothing grows over it.
function room(width, height) {
  const { at } = small, { workArea: a } = screen.getDisplayMatching(at), w = Math.min(width, a.width - 40), h = Math.min(height, a.height - 40);
  const hold = (p, was, now, from, all) => { const q = from + all - p - was < p - from ? p + was - now : p; return Math.round(now > was ? Math.max(from, Math.min(q, from + all - now)) : q); };
  return { x: hold(at.x, at.width, w, a.x, a.width), y: hold(at.y, at.height, h, a.y, a.height), width: w, height: h };
}
function fit(width, height) { win.laid = room(width, height); win.setBounds(win.laid); }
function smallWindow() {
  if (!(small.at && onScreen(small.at))) small.at = corner(null); const laid = stopped ? room(WIDE, tall()) : room(small.at.width, small.at.height);
  const w = new BrowserWindow({ ...laid, show: false, title: 'Grok Fleet', alwaysOnTop: true, resizable: false, maximizable: false, fullscreenable: false, skipTaskbar: false, acceptFirstMouse: true, ...(WIN ? { frame: false, roundedCorners: true } : { titleBarStyle: 'hidden', trafficLightPosition: LIGHTS }), backgroundColor: nativeTheme.shouldUseDarkColors ? '#171828' : '#ffffff', webPreferences: page() });
  w.laid = laid; w.setAlwaysOnTop(true, 'floating'); if (!WIN) w.setWindowButtonVisibility(!small.folded || stopped);
  let t; w.on('moved', () => { const b = w.getBounds(); if (['x', 'y', 'width', 'height'].every(k => Math.abs(b[k] - w.laid[k]) < 2)) return; w.laid = small.at = b; clearTimeout(t); t = setTimeout(keepSmall, 250); }); // moved by the person, not by fit()
  return w;
}
let offered = ''; const choices = () => { const now = `${small.on}${!stopped && (small.on || !lacking())}`; if (now !== offered) menu(); }; // the menu says which window comes next, and whether it can
function menu() {
  offered = `${small.on}${!stopped && (small.on || !lacking())}`; const mode = { label: small.on ? '큰 창으로 보기' : '작은 창으로 보기', accelerator: 'CmdOrCtrl+Shift+M', enabled: !stopped && (small.on || !lacking()), click: () => (small.on ? toBig() : win ? win.webContents.send('view', { small: true }) : toSmall()) }; // the page brings along what is typed in it
  const to = what => () => { if (stopped) return win?.show(); if (small.on && what.settings) return toBig({ then: what }); win?.webContents.focus(); win?.webContents.send('view', what); };
  if (WIN) return Menu.setApplicationMenu(Menu.buildFromTemplate([{ label: 'Grok Fleet', submenu: [{ label: '일 시키기', accelerator: 'Ctrl+N', click: to({ compose: true }) }, { label: '설정…', accelerator: 'Ctrl+,', click: to({ settings: true }) }, mode, { role: 'togglefullscreen', label: '전체 화면' }, { role: 'quit', label: '끝내기', accelerator: 'Ctrl+Q' }] }, { role: 'editMenu', label: '편집' }])); // not drawn there: only its keys are used
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'Grok Fleet', submenu: [{ role: 'about', label: 'Grok Fleet에 관하여' }, { label: '업데이트 확인…', click: to({ settings: true, update: true }) }, { type: 'separator' }, { label: '설정…', accelerator: 'Cmd+,', click: to({ settings: true }) }, { type: 'separator' }, { role: 'hide', label: '가리기' }, { role: 'hideOthers', label: '다른 앱 가리기' }, { type: 'separator' }, { role: 'quit', label: '끝내기' }] },
    { label: '일', submenu: [{ label: '일 시키기', accelerator: 'Cmd+N', click: to({ compose: true }) }] },
    { label: '편집', submenu: [{ role: 'undo', label: '실행 취소' }, { role: 'redo', label: '다시 실행' }, { type: 'separator' }, { role: 'cut', label: '오려두기' }, { role: 'copy', label: '복사' }, { role: 'paste', label: '붙여넣기' }, { role: 'selectAll', label: '모두 선택' }] },
    { label: '윈도우', submenu: [mode, { type: 'separator' }, { role: 'minimize', label: '최소화' }, { role: 'zoom', label: '확대/축소' }, { role: 'togglefullscreen', label: '전체 화면' }, { role: 'close', label: '닫기' }] },
  ]));
}
app.on('second-instance', (_, argv) => { if (!argv.includes('--behind')) summon(); });
app.on('activate', () => { if (!WIN && !QA && kind === 'accessory') app.setActivationPolicy(kind); if (app.isReady() && !win) reopened.came(); }); // `open -g` gives an app its Dock icon back
app.on('window-all-closed', () => { if (WIN) app.quit(); else stage(); }); // on a Mac the app stays, so jobs keep being collected, and the menu quits it. On Windows closed means closed: the machines go on, and it catches up when it opens again
app.on('will-quit', () => fresh?.quit({ leaving: goingDown() })); // put in once the app is gone, which then stays closed
app.on('before-quit', () => { quitting = true; if (small.at) keepSmall(); for (const [n, p] of runs) { p.kill(); if (WIN) letGo(n, p.was); } watcher?.stop(); key?.close(); unlisten?.(); });
// Windows shows notices only from an app whose Start menu entry carries the app's own name for itself.
if (WIN) app.setAppUserModelId(APP_ID);
function nameShortcut() {
  if (!app.isPackaged) return; const f = path.join(app.getPath('appData'), 'Microsoft/Windows/Start Menu/Programs/Grok Fleet.lnk');
  try { const l = shell.readShortcutLink(f); if (l.target.toLowerCase() === process.execPath.toLowerCase() && l.appUserModelId !== APP_ID) shell.writeShortcutLink(f, 'update', { ...l, appUserModelId: APP_ID }); } catch {}
}
app.whenReady().then(async () => {
  if (process.argv.includes('--self-test')) { // is the keychain there for this very build? Only a public word is sealed and opened again.
    let ok = false; try { ok = (await safeStorage.decryptStringAsync(await safeStorage.encryptStringAsync('PUBLIC-SELF-TEST'))).result === 'PUBLIC-SELF-TEST'; } catch {}
    process.stdout.write(`keychain ${ok ? 'ok' : 'failed'}\n`); return app.exit(ok ? 0 : 1);
  }
  if (QA) app.dock?.hide();
  if (WIN) nameShortcut();
  const called = !QA && !WIN && app.isActive(); // started by a person, not behind something else
  if (!bare && await settleIn()) return; // it opens again from there
  powerMonitor.on('shutdown', () => { down = Date.now(); }); // on a Mac, also when the person logs out
  powerMonitor.on('resume', () => { for (const n of [...later.keys()]) again(n, 5000); setTimeout(() => fresh?.daily(), 15_000); }); // the line was down because the Mac slept
  const ui = path.join(__dirname, 'ui');
  protocol.handle('fleet', async r => {
    const u = new URL(r.url), f = { '/index.html': 'text/html', '/app.css': 'text/css', '/app.js': 'text/javascript', '/markdown.js': 'text/javascript', '/small.js': 'text/javascript', '/os-mac.webp': 'image/webp', '/os-linux.webp': 'image/webp', '/os-windows.webp': 'image/webp' }[u.pathname];
    if (u.hostname !== 'ui' || !f) return new Response('', { status: 404 });
    return new Response((await net.fetch(pathToFileURL(path.join(ui, u.pathname)).href)).body, { headers: { 'Content-Type': f.startsWith('text/') ? `${f}; charset=utf-8` : f, 'Content-Security-Policy': "default-src 'none'; style-src 'self'; script-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'", 'X-Content-Type-Options': 'nosniff' } });
  });
  key = keyStore({ dir: app.getPath('userData'), root: ROOT, safe: safeStorage, ...(QA && { mya: process.env.GROK_FLEET_MYA || '/nonexistent' }) });
  key.onLost = () => { if (!quitting && who?.source === 'mya') setTimeout(() => connect().catch(() => {}), 1000); };
  star = stars({ file: path.join(app.getPath('userData'), 'star.json') }); watchVersions(); readSmall(); menu(); headless.show();
  if (back) { aside = true; if (!small.on) { const show = back.show.filter(m => MACHINE.test(m)).slice(0, MOST); after = show.length ? { show, quiet: true } : { list: true }; } } // as it was before it opened itself again
  const unseen = back ? back.closed : bare; if (!unseen) open({ behind: Boolean(back) && !WIN }); else if (bare) onStage(); else setTimeout(onStage, 3000);
  reopened.quiet(); await connect(); tick();
  // Another AI at work here is work too, and a stopped app has one answer for all of them.
  const heard = tools => Object.fromEntries(Object.entries(tools).map(([k, f]) => [k, async a => { if (stopped) throw new Error(OLD); let end; const cut = new Promise((_, no) => { end = () => no(new Error(OLD)); }); mcp.calls.add(end); try { return await Promise.race([f(a), cut]); } finally { mcp.calls.delete(end); mcp.at = Date.now(); } }]));
  unlisten = listen(app.getPath('userData'), heard(remote({ root: ROOT, look, run: f => OPS.run(f), stop: halt, retry: n => OPS.retry(n), answers: n => ask('answers', n), show: showFor, state: n => (NAME.test(n) ? read(path.join(ROOT, n, 'state.json')) : null), wrong: n => (later.has(n) ? null : wrong.get(n)), busy: n => runs.has(n) })));
  if (bare && !back && !stopped && !win && (!who?.source || last?.key === false || !(await ask('saved').catch(() => [0])).length) && !win) open({ front: called }); // nothing useful without one: no key yet, or no machine chosen
});
