// A pretend Grok and a hidden copy of the app, driven through its own page. No real key, account, keychain or window is touched.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import electron from 'electron';

export const GOOD = 'PUBLIC-TEST-KEY-0123456789', M = n => `bc-${String(n).repeat(8)}-0000-4000-8000-000000000000`;
export const WIN = process.platform === 'win32', MAC = WIN ? { skip: 'only on a Mac' } : {}; // what macOS alone has: its keychain, its folder permissions, shell scripts
export const wait = ms => new Promise(r => setTimeout(r, ms));
export const tmp = t => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-app-')); const clear = () => { try { fs.rmSync(d, { recursive: true, force: true }); } catch {} }; WIN ? process.on('exit', clear) : t?.after(clear); return d; }; // Windows deletes nothing that is still in use

export async function grok(t, { ms = 300, machines = 2, answer = q => `답: ${q}`, token = GOOD, exit = () => 0 } = {}) {
  const box = new Map(), seen = { posts: 0, cancels: 0, secrets: {}, erased: [], auth: new Set(), down: 0 }, files = new Map(), sent = [];
  const turnOn = n => box.set(M(n), { id: M(n), name: `Run uname -a (${n})`, status: 'IDLE', createdAt: new Date(Date.now() - n * 3600_000).toISOString(), runs: [], files: [] }); for (let n = 1; n <= machines; n++) turnOn(n);
  const server = http.createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c;
    const send = (code, o) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); }, no = (code, c) => send(code, { error: { code: c, message: c } });
    const u = new URL(req.url, 'http://x'), p = u.pathname.split('/').filter(Boolean);
    if (p[0] === 's3') return res.end(files.get(u.pathname));
    seen.auth.add(req.headers.authorization); if (req.headers.authorization !== `Bearer ${token}`) return no(401, 'unauthorized');
    if (seen.down && p[1] === 'agents' && p.length > 2) return no(seen.down, 'down'); // what this Mac's jobs ask about, not the list
    if (p[1] === 'me' && p[2] === 'secrets') { seen.secrets[p[3]] = JSON.parse(body).value; return send(201, { name: p[3] }); }
    if (p[1] === 'me') return send(200, {});
    if (p.length === 2) return send(200, { items: [...box.values()] });
    const a = box.get(p[2]); if (!a) return no(404, 'agent_not_found');
    if (req.method === 'DELETE') { if (seen.keep === a.id) return no(403, 'not_allowed'); box.delete(a.id); seen.erased.push(a.id); return send(200, {}); }
    if (p.length === 3) return send(200, { ...a, latestRunId: a.runs.at(-1)?.id });
    if (p[3] === 'artifacts') return p[4] ? send(200, { url: `http://127.0.0.1:${server.address().port}/s3/${encodeURIComponent(u.searchParams.get('path'))}` }) : send(200, { items: a.files });
    if (p[5] === 'stream') { // what the machine's agent does, as it does it; `Last-Event-ID` goes on from there
      const r = a.runs.find(x => x.id === p[4]), last = req.headers['last-event-id']; if (!r) return no(404, 'run_not_found'); seen.streams = (seen.streams ?? 0) + 1;
      res.writeHead(200, { 'Content-Type': 'text/event-stream' }); res.flushHeaders(); for (const e of r.feed.slice(last ? Number(last.split('-')[1]) + 1 : 0)) res.write(e); if (r.status !== 'RUNNING') return res.end(); r.open.add(res); res.on('close', () => r.open.delete(res)); return;
    }
    if (p[5] === 'cancel') { seen.cancels++; const r = a.runs.find(x => x.id === p[4]); r.status = 'CANCELLED'; a.status = 'IDLE'; return send(200, {}); }
    if (req.method === 'POST') {
      if (a.status === 'RUNNING') return no(409, 'agent_busy');
      const text = JSON.parse(body).prompt.text, v = k => text.match(new RegExp(`export ${k}='(.*?)'`))[1], job = v('FLEET_JOB'), shard = Number(v('FLEET_SHARD'));
      const q = text.match(/3\. Do this task:\n\n([\s\S]*?)\n\n4\. Write/)?.[1] ?? 'command', run = { id: `run-${++seen.posts}`, status: 'RUNNING', feed: [], open: new Set() }; a.runs.push(run); a.status = 'RUNNING'; sent.push({ machine: a.id, q }); seen.peak = Math.max(seen.peak ?? 0, [...box.values()].filter(x => x.status === 'RUNNING').length);
      setTimeout(() => {
        if (run.status !== 'RUNNING') return;
        const dir = `fleet/${job}/shard-${shard}/`, code = exit(q), out = { 'answer.md': answer(q), 'log.txt': 'log', 'result.json': JSON.stringify({ job, shard, tag: v('FLEET_TAG'), exit: code, starts: 1, seconds: 1 }) };
        run.updatedAt = new Date().toISOString(); a.files = Object.keys(out).map(f => ({ path: dir + f, updatedAt: '2020-01-01T00:00:00Z' }));
        for (const [f, x] of Object.entries(out)) files.set(`/s3/${encodeURIComponent(dir + f)}`, x);
        run.status = 'FINISHED'; a.status = 'IDLE'; tell(a.id, 'status', { status: 'FINISHED' }); for (const o of run.open) o.end();
      }, typeof ms === 'function' ? ms(q) : ms);
      return send(200, { run });
    }
    const r = a.runs.find(x => x.id === p[4]); return r ? send(200, { ...r, feed: undefined, open: undefined }) : no(404, 'run_not_found');
  });
  const tell = (id, event, data) => { const r = box.get(id).runs.at(-1), e = `id: ${Date.now()}-${r.feed.length}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`; r.feed.push(e); for (const o of r.open) o.write(e); };
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t?.after(() => { server.closeAllConnections(); server.close(); });
  return { tell, turnOn, seen, box, asked: () => sent, base: `http://127.0.0.1:${server.address().port}`, stop: () => { server.closeAllConnections(); server.close(); } };
}

// A Chrome folder like the real one: a Grok sign-in, and a bank's cookie that must stay where it is.
export async function chrome(dir, { login = true } = {}) {
  const { DatabaseSync } = await import('node:sqlite'), C = await import('node:crypto'), at = path.join(dir, 'Chrome'), password = 'PUBLIC-TEST-PASSWORD', key = C.pbkdf2Sync(password, 'saltysalt', 1003, 16, 'sha1');
  const seal = (host, v) => { const c = C.createCipheriv('aes-128-cbc', key, Buffer.alloc(16, 0x20)); return Buffer.concat([Buffer.from('v10'), c.update(Buffer.concat([C.createHash('sha256').update(host).digest(), Buffer.from(v)])), c.final()]); }, micros = ms => BigInt(ms + 11_644_473_600_000) * 1000n;
  const make = (profile, used, rows) => { const d = path.join(at, profile, 'Network'); fs.mkdirSync(d, { recursive: true }); const db = new DatabaseSync(path.join(d, 'Cookies')); db.exec("CREATE TABLE meta(key TEXT, value TEXT); INSERT INTO meta VALUES('version','24'); CREATE TABLE cookies(host_key TEXT, top_frame_site_key TEXT, name TEXT, value TEXT, encrypted_value BLOB, path TEXT, expires_utc INTEGER, is_secure INTEGER, is_httponly INTEGER, samesite INTEGER, has_expires INTEGER, last_access_utc INTEGER)");
    const add = db.prepare("INSERT INTO cookies VALUES(?,?,?,'',?,'/',?,1,?,?,?,?)"); for (const [host, name, v, o = {}] of rows) add.run(host, o.top ?? '', name, seal(host, v), o.session ? 0n : micros(Date.now() + (o.ms ?? 86_400_000)), o.open ? 0 : 1, o.same ?? 1, o.session ? 0 : 1, micros(used)); db.close(); };
  make('Default', 1e12, login ? [['cursor.com', 'WorkosCursorSessionToken', 'OLD-PROFILE']] : [['.bank.example', 'sid', 'BANK-CANARY']]);
  if (login) make('Profile 1', 2e12, [['cursor.com', 'WorkosCursorSessionToken', 'PUBLIC-SESSION'], ['.cursor.com', 'team', 'PUBLIC-TEAM', { open: true, same: -1 }], ['accounts.spacexsi.com', 'sso', 'PUBLIC-SSO', { session: true, same: 0 }], ['cursor.com', 'old', 'EXPIRED', { ms: -1000 }], ['cursor.com', 'part', 'PARTITIONED', { top: 'https://x.example' }], ['.bank.example', 'sid', 'BANK-CANARY'], ['notcursor.com', 'sid', 'LOOKALIKE']]);
  return { FLEET_TEST_CHROME: at, FLEET_TEST_PASSWORD: password };
}

// Windows has no polite signal to end a program: the app's window is closed instead, the way a person does it.
const leave = async port => { const at = (await fetch(`http://127.0.0.1:${port}/json`).then(r => r.json())).find(x => x.url.startsWith('fleet://')), w = new WebSocket(at.webSocketDebuggerUrl); await new Promise((ok, no) => { w.onopen = ok; w.onerror = no; }); w.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: 'window.close()', userGesture: true } })); };
export async function launch(t, { dir, base, env = {}, window = true }) { // window: false when it starts without one; again() goes to the one that is opened later
  const data = path.join(dir, 'app'), root = path.join(dir, 'fleet'); fs.mkdirSync(data, { recursive: true }); fs.rmSync(path.join(data, 'DevToolsActivePort'), { force: true });
  const clean = { ...process.env }; for (const k of Object.keys(clean)) if (/^(GROK_|ELECTRON_RUN)/.test(k)) delete clean[k];
  const p = spawn(electron, ['.', `--user-data-dir=${data}`, '--use-mock-keychain', '--mute-audio', '--remote-debugging-port=0'], { cwd: path.join(import.meta.dirname, '..'), env: { ...clean, GROK_FLEET_QA: '1', GROK_FLEET_HOME: root, GROK_BUILD_BASE_URL: base, GROK_FLEET_POLL_MS: '200', FLEET_TEST_WEB: 'http://127.0.0.1:9/agents', FLEET_TEST_START: 'list', FLEET_TEST_BAR: path.join(import.meta.dirname, 'bar.cjs'), FLEET_TEST_BAR_AT: path.join(dir, 'bar'), ...env } });
  let port, log = ''; for (const s of [p.stdout, p.stderr]) s.on('data', d => { log += d; });
  const gone = new Promise(r => p.on('exit', r)), quit = async () => { if (WIN && port) await leave(port).catch(() => {}); else p.kill('SIGTERM'); await Promise.race([gone, wait(5000).then(() => p.kill('SIGKILL'))]); };
  t?.after(quit);
  for (let n = 0; n < 200 && !port; n++) { await wait(50); try { port = fs.readFileSync(path.join(data, 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch {} }
  if (!port) throw new Error(`앱이 켜지지 않음\n${log}`);
  let ws, at = null, n = 0; const asked = new Map(), errors = [];
  const cdp = (method, params = {}) => new Promise((ok, no) => { asked.set(++n, m => (m.error ? no(new Error(m.error.message)) : ok(m.result))); ws.send(JSON.stringify({ id: n, method, params })); });
  const again = async () => { // to the app's page; after its window was replaced, to the new one
    let page; for (let i = 0; i < 200 && !page; i++) { page = (await fetch(`http://127.0.0.1:${port}/json`).then(r => r.json()).catch(() => [])).find(x => x.url.startsWith('fleet://') && x.id !== at); if (!page) await wait(50); }
    if (!page) throw new Error(`새 창이 나오지 않음\n${log.slice(-600)}`); at = page.id; ws?.close(); for (const f of asked.values()) f({ error: { message: 'the window is gone' } }); asked.clear();
    ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
    ws.onmessage = ({ data: d }) => { const m = JSON.parse(d); if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text); if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') errors.push(m.params.entry.text); asked.get(m.id)?.(m); asked.delete(m.id); };
    await cdp('Runtime.enable'); await cdp('Log.enable');
  };
  if (window) await again();
  const js = async code => { const r = await cdp('Runtime.evaluate', { expression: `(async () => { ${code} })()`, awaitPromise: true, returnByValue: true, userGesture: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? 'page error'); return r.result.value; };
  const text = () => js("return document.body?.innerText ?? ''"), says = async (what, ms = 15_000) => { for (const end = Date.now() + ms; Date.now() < end; await wait(80)) if ((typeof what === 'string' ? (await text()).includes(what) : what.test(await text()))) return; throw new Error(`화면에 「${what}」가 나오지 않음\n---\n${await text()}\n${log.slice(-600)}`); };
  const press = async label => { for (let i = 0; i < 60; i++) { if (await js(`const b = [...document.querySelectorAll('dialog[open] button, dialog[open] summary')].concat(document.querySelector('dialog[open]') ? [] : [...document.querySelectorAll('button, summary')]).find(b => !b.disabled && b.offsetParent && b.innerText.trim().includes(${JSON.stringify(label)})); if (!b) return false; b.click(); return true;`)) return; await wait(80); } throw new Error(`「${label}」 버튼이 없음\n${await text()}`); };
  const fill = (sel, v) => js(`const e = document.querySelector(${JSON.stringify(sel)}); e.value = ${JSON.stringify(v)}; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true }));`);
  const shot = async (file, { width = 1000, height = 760, dark = false } = {}) => { await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] }); await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }); await wait(250); const r = await Promise.race([cdp('Page.captureScreenshot', { format: 'png' }), wait(8000).then(() => null)]); if (r) fs.writeFileSync(file, Buffer.from(r.data, 'base64')); return Boolean(r); };
  const screens = async () => { // the machines' own screens: what each shows and how big it is
    const all = (await fetch(`http://127.0.0.1:${port}/json`).then(r => r.json())).filter(x => x.type === 'page' && !x.url.startsWith('fleet://'));
    return Promise.all(all.map(x => new Promise((ok, no) => { const w = new WebSocket(x.webSocketDebuggerUrl); w.onerror = no; w.onopen = () => w.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: 'JSON.stringify([location.pathname, innerWidth, innerHeight, document.visibilityState])', returnByValue: true } })); w.onmessage = ({ data }) => { const [url, width, height, seen] = JSON.parse(JSON.parse(data).result.result.value); w.close(); ok({ url, width, height, seen: seen === 'visible' }); }; })));
  };
  const pages = async () => (await fetch(`http://127.0.0.1:${port}/json`).then(r => r.json())).filter(x => x.url.startsWith('fleet://')).length;
  const bar = async what => { const f = path.join(dir, 'bar'); fs.rmSync(`${f}.done`, { force: true }); fs.writeFileSync(`${f}.tmp2`, what ?? 'look'); fs.renameSync(`${f}.tmp2`, `${f}.ask`); for (let i = 0; i < 200; i++) { await wait(40); try { return JSON.parse(fs.readFileSync(`${f}.done`, 'utf8')); } catch {} } throw new Error(`no answer from the menu bar\n${log.slice(-600)}`); }; // test/bar.cjs, inside the app
  return { pages, bar, screens, again, js, text, says, press, fill, shot, cdp, quit, errors, root, data, p, log: () => log };
}
export async function ready(t, app, machines = 2) { // through the first-start pages
  await app.says('Grok 키를 넣어 주세요'); await app.fill('input[type=password]', GOOD); await app.press('다음'); await app.says('쓸 기기를 골라 주세요'); await app.says('Run uname -a (1)');
  await app.js("document.querySelectorAll('.list input[type=checkbox]').forEach(b => { b.checked = true; }); document.querySelectorAll('.list select').forEach(s => { s.value = 'mac'; })"); await app.press('이 기기 쓰기'); await app.says(machines > 1 ? `${machines}대 모두 쉬고` : '지금은 쉬고');
}
