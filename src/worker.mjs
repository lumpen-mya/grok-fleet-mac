// One helper process. The first message brings the key; it stays in memory here and is never written, logged or sent back.
// `watch` answers questions about machines and jobs. `run` carries one job to its end, like the terminal command does.
import path from 'node:path';
import os from 'node:os';
import finder from './find.cjs';
const port = process.parentPort, home = os.homedir();
if (process.platform !== 'win32') process.env.PATH = [path.join(home, '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin', process.env.PATH ?? '/usr/bin:/bin'].join(':');
console.log = () => {}; // the engine tells a terminal how it goes; the app reads the saved state instead

const plain = e => ({ message: String(e?.message ?? e).slice(0, 400), status: e?.status ?? null, passing: Boolean(e?.offline || e?.status === 429 || e?.status >= 500) });
port.once('message', async ({ data: { role, base, key, root, file, fresh } }) => {
  process.env.GROK_FLEET_HOME = root; process.env.GROK_FLEET_POLL_MS ??= '10000'; // someone is watching
  const E = await import('../engine/grok-fleet.mjs'), U = await import('../engine/ui.mjs');
  const secret = key ?? E.savedKey(), api = E.client(base ?? undefined, secret);
  if (role === 'run') {
    try { await E.run(E.readJob(file), { api, fresh }); port.postMessage({ done: true }); } catch (e) { port.postMessage({ error: plain(e) }); }
    return setTimeout(() => process.exit(0), 50); // leaving also lets go of the job's lock
  }
  let signing = null; process.on('exit', () => signing?.abort());
  const state = U.watch({ root, saved: E.saved, api });
  const ops = {
    state: async () => { const s = await state(); return { ...s, machines: s.machines.map(m => ({ ...m, kind: E.kindOf(m.id) })), limit: { atOnce: E.limit(), most: E.MOST, each: E.EACH } }; },
    setLimit: n => E.setLimit(n),
    check: () => api('GET', '/v1/me').then(() => true),
    web: async () => { const have = new Set(E.saved().map(m => m.id)); return (await E.webMachines(api)).map(a => ({ id: a.id, name: String(a.name ?? '').slice(0, 80), created: a.createdAt, status: a.status, saved: have.has(a.id) })); },
    saved: () => E.saved(),
    remember: list => {
      const ok = (Array.isArray(list) ? list : []).map(m => ({ id: E.machineId(m?.id ?? ''), label: m?.label }));
      for (const m of ok) { if (!m.id) throw new Error('기기 주소가 아니에요.'); if (!E.labelOk(m.label)) throw new Error('이름은 mac이나 linux-2처럼 영어 소문자, 숫자, 하이픈으로 20자까지 적어 주세요.'); }
      E.remember(ok); return true;
    },
    answers: name => U.readAnswers(root, String(name)),
    plan: f => { const j = E.readJob(f); return { pieces: j.items.length, machines: j.machines.length }; },
    cancel: name => E.cancel(name, api).then(Boolean),
    retry: name => Boolean(E.retry(name)),
    stopLogin: () => { signing?.abort(); },
    secret: ([ai, value]) => E.putSecret(ai, value, api),
    login: async () => { // Claude's own sign-in, in a terminal nobody sees: its page opens in the browser and the token goes straight on
      const { GROK_BUILD_API_KEY, GROK_BUILD_BASE_URL, ...env } = process.env, at = await finder.find('claude', { env }); if (!at) throw new Error('NO_CLAUDE');
      await api('GET', '/v1/me'); signing?.abort(); signing = new AbortController(); const mine = signing, late = setTimeout(() => mine.abort(), 10 * 60_000);
      const r = await E.signIn(['claude', 'setup-token'], { ...env, PATH: at.PATH }, { stdin: 'none', signal: signing.signal, show: () => {} });
      clearTimeout(late); if (mine.signal.aborted) throw new Error('로그인을 취소했어요. 저장된 건 없어요.');
      if (!r.token) throw new Error('로그인이 끝나지 않아서 아무것도 저장하지 않았어요.');
      return E.putSecret('claude', r.token, api);
    },
  };
  port.on('message', async ({ data: { id, op, arg } }) => {
    try { port.postMessage({ id, value: await ops[op](arg) }); } catch (e) { port.postMessage({ id, error: plain(e) }); }
  });
  port.postMessage({ ready: true, key: Boolean(secret) });
});
