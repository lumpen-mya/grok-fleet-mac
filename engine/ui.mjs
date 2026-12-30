// grok-fleet ui: one page, on this computer only, with the machines, the jobs and a way into each machine's screen.
// The web app does not let itself be shown inside another page (X-Frame-Options), so each machine opens in its own tab.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const NAME = /^[a-z0-9][a-z0-9-]{0,40}$/, WEB = 'https://cursor.com/agents';
const read = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
const json = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const within = (p, ms) => { let t; return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(new Error('응답이 없습니다')), ms); })]).finally(() => clearTimeout(t)); };
function working(dir) { // is the command that collects this job still running here?
  const pid = Number(read(path.join(dir, 'lock')));
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

const FILES = ['ui.mjs', 'ui.html'].map(f => path.join(path.dirname(fileURLToPath(import.meta.url)), f));
const built = () => Math.max(...FILES.map(f => fs.statSync(f).mtimeMs));
const IDLE = 12 * 3600_000; // nobody looked for this long: it turns itself off

// The page that is on for this folder, if any. `fresh` is false when it runs an older version or lost its key, so it should be started again.
export async function running(root) {
  const at = json(path.join(root, 'ui.json')); if (!at?.url) return null;
  const who = await fetch(new URL('/api/ping', at.url), { signal: AbortSignal.timeout(2000) }).then(r => r.json()).catch(() => null);
  return who?.app === 'grok-fleet' && who.root === root ? { url: at.url, pid: who.pid, fresh: who.built === built() && who.key } : null;
}

export function listJobs(root, limit = 30) {
  let names = []; try { names = fs.readdirSync(root).filter(n => NAME.test(n)); } catch {}
  return names.flatMap(name => {
    const dir = path.join(root, name), s = json(path.join(dir, 'state.json'));
    if (!Array.isArray(s?.shards)) return [];
    return [{ name, at: fs.statSync(path.join(dir, 'state.json')).mtimeMs, working: working(dir), ai: s.about?.ai ?? null, model: s.about?.model ?? null, ask: s.about?.ask ?? null,
      pieces: s.shards.map((x, i) => ({ status: x.status, machine: x.agentId ?? null, item: s.about?.items?.[i] ?? null, note: x.note ?? '', ...(x.missing && { missing: x.missing }) })) }];
  }).sort((a, b) => b.at - a.at).slice(0, limit);
}
export function readAnswers(root, name) {
  const s = NAME.test(name) && json(path.join(root, name, 'state.json'));
  if (!Array.isArray(s?.shards)) return null;
  return s.shards.map((_, i) => {
    const dir = path.join(root, name, 'out', `shard-${i + 1}`), said = read(path.join(dir, 'answer.md')), log = said ? null : read(path.join(dir, 'log.txt'));
    const all = (said ?? log ?? '').trim(), text = said ? all.slice(0, 200_000) : all.slice(-6_000); // the end of a log is what tells
    return { kind: said ? 'answer' : log ? 'log' : null, text, ...(text.length < all.length && { cut: true }) };
  });
}

// What an answer says, on one line for a small card: its sentences. Headings, tables and code count only when there is nothing else.
export function gist(a) {
  const text = a?.text ?? '', words = a?.kind === 'log' ? '' : text.replace(/```[\s\S]*?(```|$)/g, '\n').split('\n').filter(l => !/^\s*(#{1,6}\s|\||-{3,}\s*$)/.test(l)).join(' ');
  return (words.trim() ? words : text).replace(/\s+/g, ' ').trim().slice(0, 260);
}
// What the machine's card shows: the piece it is on, the last thing it said, and which AIs were seen working or asking for a sign-in there.
export function machineView(root, jobs, id) {
  const mine = jobs.flatMap(j => j.pieces.map((p, i) => ({ j, p, i })).filter(x => x.p.machine === id));
  const on = mine.find(x => x.p.status === 'running'), ended = mine.filter(x => ['done', 'failed', 'lost'].includes(x.p.status)), end = ended.filter(x => x.j === ended[0].j).at(-1), can = new Map();
  for (const { j, p } of mine) { // newest first: the first word on an AI is the one that counts
    const need = p.note.match(/^로그인 필요 — (\w+)/)?.[1], ai = need ?? j.ai;
    if (ai && !['grok', 'cursor'].includes(ai) && !can.has(ai) && (need || p.status === 'done')) can.set(ai, !need);
  }
  const wrong = end && end.p.status !== 'done', said = end && !wrong ? gist(readAnswers(root, end.j.name)?.[end.i]) : '';
  return { now: on ? { job: on.j.name, piece: on.i + 1, of: on.j.pieces.length, item: on.p.item, working: on.j.working } : null,
    last: end ? { job: end.j.name, item: end.p.item, at: end.j.at, wrong, text: wrong ? end.p.note.slice(0, 160) : said } : null,
    can: mine.length ? [{ ai: 'grok', ok: true }, ...[...can].map(([ai, ok]) => ({ ai, ok }))] : [] };
}

// The machines and jobs as they are now. The terminal's page and the Mac app both look through this.
export function watch({ root, saved, api }) {
  let last = { at: 0, by: new Map(), error: null, key: true }, asking = null;
  const known = new Map(); // which AIs worked on which machine: a new run of the same job puts the old proof away
  async function ask() {
    const by = new Map(), wrong = [];
    await Promise.all(saved().map(async m => {
      try {
        const r = await within(api('GET', `/v1/agents/${m.id}`), 10_000), a = r.agent ?? r;
        by.set(m.id, { status: a.status, title: a.name, created: a.createdAt, updated: a.updatedAt });
      } catch (e) {
        if (e.status === 404 || e.status === 410) by.set(m.id, { status: 'GONE' });
        else { wrong.push(e); by.set(m.id, last.by.get(m.id) ?? { status: 'UNKNOWN' }); }
      }
    }));
    const e = wrong[0];
    last = { at: Date.now(), by, key: !(e?.status === 401 || e?.status === 403), error: !e ? null : e.status === 401 || e.status === 403 ? '키 연결이 끊겼습니다. 터미널에서 grok-fleet ui를 다시 실행합니다.' : '그록에서 기기 상태를 가져오지 못했습니다. 잠시 뒤 다시 확인합니다.' };
  }
  function view(...a) {
    const v = machineView(...a), k = known.get(a[2]) ?? new Map(); known.set(a[2], k);
    for (const c of v.can) k.set(c.ai, c.ok);
    return { ...v, can: [...k].map(([ai, ok]) => ({ ai, ok })) };
  }
  async function state() {
    if (Date.now() - last.at > 5000 || saved().some(m => !last.by.has(m.id))) await (asking ??= ask().finally(() => { asking = null; }));
    const list = saved(), seen = {}, jobs = listJobs(root);
    return { machines: list.map(m => {
      const nth = seen[m.label] = (seen[m.label] ?? 0) + 1, many = list.filter(x => x.label === m.label).length > 1;
      return { id: m.id, name: many ? `${m.label} ${nth}` : m.label, url: `${WEB}/${m.id}`, ...last.by.get(m.id), ...view(root, jobs, m.id) };
    }), jobs, error: last.error, key: last.key };
  }
  return state;
}

export async function serve({ root, saved, api, port = 4765, tries = 10 }) {
  const state = watch({ root, saved, api }), mine = built(); let seenAt = Date.now(), key = true;
  const page = fs.readFileSync(FILES[1], 'utf8');
  const server = http.createServer(async (req, res) => {
    const send = (code, body, type = 'application/json', more = {}) => {
      res.writeHead(code, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cross-Origin-Resource-Policy': 'same-origin', ...more });
      res.end(type === 'application/json' ? JSON.stringify(body) : body);
    };
    try {
      const here = server.address().port;
      // Only a page opened at this address may ask: another site's name pointed at this computer is refused.
      if (![`127.0.0.1:${here}`, `localhost:${here}`].includes(req.headers.host)) return send(403, { error: 'host' });
      if (req.method !== 'GET') return send(405, { error: 'method' });
      const u = new URL(req.url, 'http://x');
      if (u.pathname === '/') {
        const nonce = randomBytes(16).toString('base64');
        return send(200, page.replaceAll('__NONCE__', nonce), 'text/html', { 'Content-Security-Policy': `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; connect-src 'self'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'` });
      }
      if (u.pathname === '/api/ping') return send(200, { app: 'grok-fleet', root, pid: process.pid, built: mine, key });
      seenAt = Date.now();
      if (u.pathname === '/api/state') { const s = await state(); key = s.key; return send(200, s); }
      if (u.pathname === '/api/job') { const a = readAnswers(root, u.searchParams.get('name') ?? ''); return a ? send(200, a) : send(404, { error: 'job' }); }
      return send(404, { error: 'path' });
    } catch { if (!res.headersSent) send(500, { error: 'server' }); else res.end(); }
  });
  for (let n = 0; ; n++) {
    const at = port && port + n;
    try {
      await new Promise((ok, no) => { server.once('error', no); server.listen(at, '127.0.0.1', () => { server.off('error', no); ok(); }); });
      const url = `http://127.0.0.1:${server.address().port}/`, note = path.join(root, 'ui.json');
      fs.mkdirSync(root, { recursive: true, mode: 0o700 }); fs.writeFileSync(note, JSON.stringify({ url }));
      const t = setInterval(() => { if (Date.now() - seenAt > IDLE) { server.closeAllConnections(); server.close(); } }, 60_000); t.unref();
      server.on('close', () => { clearInterval(t); if (json(note)?.url === url) fs.rmSync(note, { force: true }); });
      return { url, server };
    } catch (e) { if (e.code !== 'EADDRINUSE' || n >= tries) throw e; }
  }
}
