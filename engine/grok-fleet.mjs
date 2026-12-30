#!/usr/bin/env node
// grok-fleet: splits one job over several Grok Build cloud agents and picks up where it stopped.
// The API key comes from Mya (mya-secret, never readable), from GROK_BUILD_API_KEY, or from the file `grok-fleet setup` made. It is never printed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline/promises';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = process.env.GROK_FLEET_HOME || path.join(os.homedir(), '.grok-fleet');
const POLL = Number(process.env.GROK_FLEET_POLL_MS || 30_000);
const FULL_WAIT = Number(process.env.GROK_FLEET_FULL_WAIT_MS || 60_000);
const LATE = 12; // a Mac uploads its files a few seconds after its turn ends: looks this many times, 5 seconds apart
const FULL_LIMIT = 20; // a finished agent holds its slot for about 10 minutes
const ACTIVE = new Set(['CREATING', 'RUNNING', 'WAITING_FOR_BACKGROUND_WORK']);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const say = (...a) => console.log(new Date().toTimeString().slice(0, 8), ...a);
const die = m => { console.error(m); process.exit(1); };

// ---------- job ----------
export function readJob(file) {
  const job = JSON.parse(fs.readFileSync(file, 'utf8'));
  const bad = m => { throw new Error(`${path.basename(file)}: ${m}`); };
  if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(job.name || '')) bad('name은 소문자·숫자·하이픈 41자 이내여야 합니다.');
  const text = v => typeof v === 'string' && v.trim();
  if (!text(job.command) === !text(job.prompt)) bad('command(명령)와 prompt(AI에게 시킬 말) 중 하나만 적습니다.');
  const ai = text(job.prompt) ? job.ai ?? 'grok' : undefined;
  if (!text(job.prompt) && job.ai !== undefined) bad('ai는 prompt와 같이 씁니다.');
  if (ai && !BUILT_IN.has(ai) && !Object.hasOwn(CLI, ai)) bad(`ai는 ${[...BUILT_IN, ...Object.keys(CLI)].join('·')} 중 하나입니다.`);
  if (job.model !== undefined && !/^[\w.:/@[\]=,-]{1,80}$/.test(job.model)) bad('model에 쓸 수 없는 글자가 있습니다.');
  let machines;
  if (job.machines !== undefined) {
    const list = typeof job.machines === 'string' ? saved().filter(m => job.machines === 'all' || m.label === job.machines).map(m => m.id) : job.machines;
    if (!Array.isArray(list) || !list.length) bad(typeof job.machines === 'string' ? `「${job.machines}」로 저장한 기기가 없습니다. grok-fleet machines로 봅니다.` : 'machines는 웹에서 만든 기기 주소 목록이거나 저장한 이름이어야 합니다.');
    machines = [...new Set(list.map(m => machineId(m) ?? bad(`기기 주소가 아닙니다: ${m}`)))];
    if (job.env) bad('machines를 쓰면 env는 적지 않습니다.');
    if (job.model && !Object.hasOwn(CLI, ai ?? '')) bad('이 기기의 모델은 웹에서 고른 것이 쓰입니다. model은 ai가 claude·codex·gemini일 때 적습니다.');
  } else if (!job.repo === !job.env) bad('repo(저장소 주소)와 env(저장된 환경 이름) 중 하나만 적습니다.');
  if (job.ref && !/^[\w./-]+$/.test(job.ref)) bad('ref에 쓸 수 없는 글자가 있습니다.');
  const items = job.items ?? Array.from({ length: job.shards ?? 0 }, () => null);
  if (!Array.isArray(items) || !items.length || items.length > 200) bad('shards(개수) 또는 items(목록)를 1~200개로 적습니다.');
  const max = Math.min(job.maxParallel ?? machines?.length ?? 3, machines?.length ?? Infinity, MOST);
  if (!Number.isInteger(max) || max < 1) bad('maxParallel은 1 이상의 정수여야 합니다.');
  return { retries: 3, ...job, items, maxParallel: max, ...(machines && { machines }), ...(ai && { ai }) };
}
const quote = s => `'${String(s).replaceAll("'", `'\\''`)}'`;
export const machineId = m => String(m).match(/^(?:https:\/\/(?:www\.)?cursor\.com\/agents\/)?(bc-[0-9a-f-]{36})$/)?.[1];
const SAVED = () => path.join(ROOT, 'machines.json');
export const saved = () => { try { return JSON.parse(fs.readFileSync(SAVED(), 'utf8')); } catch { return []; } };

// ---------- which AI does the work ----------
// grok and cursor are the machine's own agent (one product now), with the model picked on the web. The others are their makers' command
// line tools, installed on the machine when missing. Sign-in comes from the machine (a secret or a sign-in done there), never from here.
const BUILT_IN = new Set(['grok', 'cursor']);
// npm puts the commands in .local/bin, and on Windows in .local itself
const npm = p => `npm install -g --no-audit --no-fund --prefix "$HOME/.local" ${p}`;
const CLI = {
  claude: {
    install: `case "$(uname -s)" in MINGW*|MSYS*) powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://claude.ai/install.ps1 | iex" ;; *) curl -fsSL https://claude.ai/install.sh | bash ;; esac`,
    login: `if [ -n "$CLAUDE_CODE_OAUTH_TOKEN" ] || env -u ANTHROPIC_API_KEY claude auth status 2>/dev/null </dev/null | grep -q '"loggedIn": true'; then unset ANTHROPIC_API_KEY
else need "$ANTHROPIC_API_KEY" "내 터미널에서 grok-fleet login claude를 실행합니다. 이미 했으면 웹에서 새 기기를 켭니다(CLAUDE_CODE_OAUTH_TOKEN)."; fi`,
    run: m => `IS_SANDBOX=1 claude -p --dangerously-skip-permissions${m && ` --model ${m}`} < "$P" > "$A"`,
  },
  codex: {
    install: npm('@openai/codex'),
    login: `if codex login status 2>&1 | grep -q ChatGPT; then unset OPENAI_API_KEY CODEX_API_KEY
else need "$CODEX_API_KEY" "기기의 웹 터미널에서 codex login --device-auth로 로그인합니다."; fi`,
    run: m => `codex exec --skip-git-repo-check --dangerously-bypass-approvals-and-sandbox${m && ` --model ${m}`} -o "$A" - < "$P"`,
  },
  gemini: {
    install: npm('@google/gemini-cli'),
    login: 'need "$GEMINI_API_KEY" "내 터미널에서 grok-fleet login gemini를 실행하고 job.json에 allowPaidModel: true를 적습니다."',
    run: m => `gemini --skip-trust --approval-mode yolo${m && ` --model ${m}`} -p "$(cat "$P")" > "$A"`,
  },
};
export const shardText = (job, i) => job.prompt
  .replaceAll('{i}', String(i + 1)).replaceAll('{n}', String(job.items.length)).replaceAll('{item}', () => String(job.items[i] ?? ''));
function aiCommand(job, i) {
  if (BUILT_IN.has(job.ai)) return '[ -s "$FLEET_OUT_DIR/answer.md" ] || { echo "answer.md is missing"; exit 1; }\ncat "$FLEET_OUT_DIR/answer.md"';
  const c = CLI[job.ai], text = shardText(job, i);
  let mark = 'FLEET_PROMPT_END';
  while (text.includes(mark)) mark += '_';
  return `export PATH="$HOME/.local/bin:$HOME/.local:$PATH" P="$FLEET_STATE_DIR/prompt.txt" A="$FLEET_OUT_DIR/answer.md"
need() {
  if [ -z "$1" ]; then echo "FLEET_NEEDS_LOGIN ${job.ai}: $2"; exit 78; fi
  [ "${job.allowPaidModel === true ? 1 : 0}" = 1 ] || { echo "FLEET_NEEDS_LOGIN ${job.ai}: API 키는 쓴 만큼 요금이 나갑니다. 그래도 쓰려면 job.json에 allowPaidModel: true를 적습니다."; exit 78; }
}
cat > "$P" <<'${mark}'
${text}
${mark}
command -v ${job.ai} >/dev/null || { ${c.install} >/dev/null 2>&1; command -v ${job.ai} >/dev/null || { echo "${job.ai} 설치 실패"; exit 70; }; }
${job.ai} --version </dev/null
${c.login}
${c.run(job.model ? quote(job.model) : '')}
code=$?
cat "$A" 2>/dev/null
exit $code`;
}
export const shardCommand = (job, i) => job.prompt ? aiCommand(job, i) : job.command
  .replaceAll('{i}', String(i + 1)).replaceAll('{n}', String(job.items.length)).replaceAll('{item}', () => quote(job.items[i] ?? ''));

export function shardScript(job, i, tag = '') {
  const runner = fs.readFileSync(path.join(HERE, 'runner.sh'), 'utf8');
  const cmd = shardCommand(job, i);
  let mark = 'FLEET_CMD_END';
  while (cmd.includes(mark)) mark += '_';
  const vars = { FLEET_JOB: job.name, FLEET_SHARD: i + 1, FLEET_TOTAL: job.items.length, FLEET_REF: job.ref || '', FLEET_TAG: tag };
  return [
    '#!/bin/bash',
    ...Object.entries(vars).map(([k, v]) => `export ${k}=${quote(v)}`),
    `mkdir -p "$HOME/.fleet/$FLEET_JOB/$FLEET_SHARD"`,
    `cat > "$HOME/.fleet/$FLEET_JOB/$FLEET_SHARD/cmd.sh" <<'${mark}'`, cmd, mark,
    ...runner.split('\n').slice(1),
  ].join('\n').trimEnd() + '\n';
}
export function shardPrompt(job, i, tag) {
  const script = shardScript(job, i, tag), own = BUILT_IN.has(job.ai), file = `~/.fleet/${job.name}-${i + 1}.sh`;
  let mark = 'FLEET_SCRIPT_END';
  while (script.includes(mark)) mark += '_';
  const end = (n) => `${n}. End with the line it printed that starts with FLEET_RESULT, copied exactly, as the last line of your reply. If it exits with 74, end with the FLEET_SETUP_FAILED line instead.`;
  return `You are worker ${i + 1} of ${job.items.length} for the batch job "${job.name}". ${own ? 'Do the task in step 3 yourself and report through the script below. Do not commit, push or open a pull request unless the task says so.' : 'Only run the script below and report. Do not edit repository files, commit, push, open a pull request, or try to fix a failing command.'}

1. From the root of the repository checkout, run this block exactly as written:

mkdir -p ~/.fleet && cat > ${file} <<'${mark}'
${script}${mark}
shasum -a 256 ${file} 2>/dev/null || sha256sum ${file}

The checksum must be ${createHash('sha256').update(script).digest('hex')}. If it differs, write the file again.

${own ? `2. Run \`bash ${file} begin\`. It prints FLEET_READY and the output folder.
3. Do this task:

${shardText(job, i)}

4. Write your complete final answer to answer.md in that output folder. Put any file to hand over there too.
5. Then run \`bash ${file}\` from the repository root.
${end(6)}` : `2. Run \`bash ${file}\` as a background task and wait until it exits. It can take hours. Do not end your turn before it exits.
3. If it exits with 75, or the machine restarted, run the same command again: it continues from its saved state.
${end(4)}`}`;
}
const RESUME = (job, i, tag) => BUILT_IN.has(job.ai) ? `The previous turn ended before the result was reported. Go on from where you stopped: finish the task if it is not finished, then do the remaining steps, ending with the FLEET_RESULT line. The instructions again:\n\n${shardPrompt(job, i, tag)}` : `The previous turn ended before the script reported. Run \`bash ~/.fleet/${job.name}-${i + 1}.sh\` again from the repository root as a background task, wait until it exits, and end with its FLEET_RESULT line copied exactly. It continues from its saved state. If that file is missing, follow this from the start:\n\n${shardPrompt(job, i, tag)}`;

// ---------- API ----------
class ApiError extends Error {
  constructor(status, code, message) { super(`${status} ${code || ''} ${message || ''}`.trim()); this.status = status; this.code = code; this.text = message || ''; }
}
// Grok or the line is down for now: the same request may well go through later.
export const passing = e => Boolean(e?.offline) || (e instanceof ApiError && (e.status === 429 || e.status >= 500));
export function client(base = process.env.GROK_BUILD_BASE_URL || 'https://api.cursor.com', key = process.env.GROK_BUILD_API_KEY) {
  const u = new URL(base);
  if (u.protocol !== 'https:' && !['127.0.0.1', 'localhost'].includes(u.hostname)) throw new Error('API 주소는 https여야 합니다.');
  return async function api(method, route, body) {
    let doubt = false; // an earlier try may have arrived although its answer did not
    for (let n = 0; ; n++) {
      let res, text;
      try {
        res = await fetch(base.replace(/\/$/, '') + route, {
          method, signal: AbortSignal.timeout(60_000),
          headers: { Authorization: `Bearer ${key}`, ...(body && { 'Content-Type': 'application/json' }) },
          body: body && JSON.stringify(body),
        });
        text = await res.text();
      } catch (e) {
        // Safe to repeat: create carries its own agentId, a repeated follow-up answers agent_busy, and `doubt` tells that one from a machine someone else is using.
        doubt = true;
        if (n >= 8) throw Object.assign(new Error(`그록에 연결하지 못했습니다(${e.cause?.code ?? e.message}).`), { offline: true, doubt });
        await sleep(Math.min(POLL, 1000 * 2 ** n)); continue;
      }
      if ((res.status === 429 || res.status >= 500) && n < 8) {
        const after = Number(res.headers.get('retry-after'));
        doubt ||= res.status >= 500;
        await sleep(after > 0 ? after * 1000 : Math.min(POLL, 1000 * 2 ** n)); continue;
      }
      let json = {};
      try { json = text ? JSON.parse(text) : {}; } catch {}
      if (res.ok) return json;
      const err = json.error && typeof json.error === 'object' ? json.error : { code: json.error, message: json.message };
      throw Object.assign(new ApiError(res.status, err.code, err.message || text.slice(0, 300)), { doubt: doubt || res.status >= 500 });
    }
  };
}
const latest = async (api, id) => { const a = await api('GET', `/v1/agents/${id}`); return (a.agent ?? a).latestRunId ?? null; };
const billing = e => e instanceof ApiError && /prepaid|balance|billing|add funds|top-up/i.test(e.text);

// ---------- state ----------
const dirOf = name => path.join(ROOT, name);
function save(dir, state) {
  const f = path.join(dir, 'state.json');
  fs.writeFileSync(f + '.tmp', JSON.stringify(state, null, 1));
  for (let n = 0; ; n++) { // Windows refuses for a moment while someone else is reading the old one
    try { return fs.renameSync(f + '.tmp', f); } catch (e) { if (process.platform !== 'win32' || !['EPERM', 'EACCES', 'EBUSY'].includes(e.code) || n > 40) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25); }
  }
}
const load = dir => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8')); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } };
function lock(dir) {
  const f = path.join(dir, 'lock');
  for (;;) {
    try { fs.writeFileSync(f, String(process.pid), { flag: 'wx' }); break; } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      const pid = Number(fs.readFileSync(f, 'utf8'));
      let up = false;
      try { process.kill(pid, 0); up = pid > 0; } catch (k) { up = k.code === 'EPERM'; }
      if (up) throw new Error(`이미 실행 중입니다(pid ${pid}). 그 창에서 Ctrl-C로 멈춘 뒤 다시 하십시오.`);
      fs.rmSync(f, { force: true });
    }
  }
  const free = () => { try { if (fs.readFileSync(f, 'utf8') === String(process.pid)) fs.rmSync(f); } catch {} }; process.on('exit', free);
  for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { say('멈췄습니다. 클라우드 작업은 계속 돌고, 같은 명령을 다시 실행하면 이어집니다.'); process.exit(130); });
  return free;
}

// ---------- how many at once ----------
// One limit for all that this computer started: jobs in the app, in a terminal, or asked by another AI are counted together. Grok's own limit, by plan, comes on top.
export const MOST = 8, EACH = { mac: 3, windows: 2 }; // Macs and Windows machines are few and shared out fairly by Grok
const USUAL = 4, LIMIT = () => path.join(ROOT, 'limit.json'), KINDS = () => path.join(ROOT, 'kinds.json'), readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const fits = n => Number.isInteger(n) && n >= 1 && n <= MOST;
export const limit = () => { const n = readJson(LIMIT())?.atOnce; return fits(n) ? n : USUAL; };
export function setLimit(n) {
  if (!fits(n)) throw new Error(`동시에 일하는 기기는 1~${MOST}대로 정합니다.`);
  fs.mkdirSync(ROOT, { recursive: true, mode: 0o700 }); fs.writeFileSync(LIMIT(), JSON.stringify({ atOnce: n })); return n;
}
// Grok does not say what a machine is. It tells with its first result; until then its name does.
export const kindOf = id => readJson(KINDS())?.[id] ?? saved().find(m => m.id === id)?.label?.match(/^(mac|win|linux)/)?.[0].replace('win', 'windows') ?? null;
function learn(id, uname) {
  const kind = /^darwin/i.test(uname) ? 'mac' : /^(mingw|msys|cygwin|windows)/i.test(uname) ? 'windows' : /^linux/i.test(uname) ? 'linux' : null, all = readJson(KINDS()) ?? {};
  if (kind && all[id] !== kind) fs.writeFileSync(KINDS(), JSON.stringify({ ...all, [id]: kind }));
}
const alive = f => { let pid = 0; try { pid = Number(fs.readFileSync(f, 'utf8')); process.kill(pid, 0); return pid > 0; } catch (e) { return e.code === 'EPERM'; } };
const pieces = (up, open) => fs.readdirSync(ROOT).filter(n => alive(path.join(ROOT, n, 'lock')) === up).flatMap(n => readJson(path.join(ROOT, n, 'state.json'))?.shards ?? []).filter(x => x.agentId && (x.status === 'running' || open.some(k => x[k])));
// A piece nobody here follows any more (the app or the terminal was closed) may still be at work in the cloud: it takes up a place until Grok says its turn is over.
const over = new Set(), asked = new Map(), mine = x => (x.status === 'running' && !x.maybe ? x.runId : null), turnOf = x => `${x.agentId} ${mine(x) ?? `after ${x.prior}`}`;
const left = () => pieces(false, ['starting', 'maybe']).filter(x => !over.has(turnOf(x)));
const askLeft = api => Promise.all(left().map(async x => {
  const k = turnOf(x); if (Date.now() - (asked.get(k) ?? 0) < POLL) return; asked.set(k, Date.now());
  try {
    const run = mine(x) ?? await latest(api, x.agentId), r = run && run !== x.prior ? await api('GET', `/v1/agents/${x.agentId}/runs/${run}`) : null;
    if (!ACTIVE.has((r?.run ?? r)?.status)) over.add(k);
  } catch (e) { if (!passing(e)) over.add(k); } // gone, so not at work; out of reach for now counts as at work
}));
// Is there room for one more machine? If so its piece is marked before anyone else may ask, so two jobs cannot both take the last place.
async function room(s, keep, api) {
  await askLeft(api);
  const door = path.join(ROOT, '.door');
  for (;;) {
    try { fs.mkdirSync(door); break; } catch (e) { if (e.code !== 'EEXIST') throw e; }
    if (Date.now() - (fs.statSync(door, { throwIfNoEntry: false })?.mtimeMs ?? Date.now()) > 10_000) { try { fs.rmdirSync(door); } catch {} } // left by one that was cut off
    await sleep(20);
  }
  try {
    const on = [...new Set([...pieces(true, ['starting']), ...left()].map(x => x.agentId))], kind = kindOf(s.agentId);
    if (on.includes(s.agentId)) return false; // another job of this computer has it, even if its turn just ended
    if (on.length >= limit() || on.filter(id => kindOf(id) === kind).length >= (EACH[kind] ?? MOST)) return false;
    s.starting = true; delete s.prior; keep(); return true;
  } finally { try { fs.rmdirSync(door); } catch {} }
}

// ---------- results ----------
export function parseResult(text, job, i, tag) {
  const line = String(text || '').split('\n').map(l => l.trim().replace(/^[`*]+|[`*]+$/g, '')).filter(l => l.startsWith('FLEET_RESULT ')).pop();
  try {
    const r = JSON.parse(line.slice(13));
    return r.job === job.name && r.shard === i + 1 && Number.isInteger(r.exit) && (!tag || r.tag === tag) ? r : null;
  } catch { return null; }
}
// Artifact paths come from the cloud machine: keep every file inside the shard's own folder.
export function localPath(remote, job, i, outDir) {
  const key = `fleet/${job.name}/shard-${i + 1}/`, at = remote.indexOf(key);
  if (at < 0) return null;
  const root = path.join(outDir, `shard-${i + 1}`), full = path.resolve(root, remote.slice(at + key.length));
  return full.startsWith(root + path.sep) ? full : null;
}
async function collect(api, job, i, agentId, outDir, tag, ended) {
  // Without an artifact list (not every machine type documents one) the reply text is used and marked unverified.
  const { items = [], none } = await api('GET', `/v1/agents/${agentId}/artifacts`).catch(e => { if (e instanceof ApiError && e.status !== 401) return { none: true }; throw e; });
  let result = null, files = 0, late = false; const missing = [];
  for (const a of items) {
    const to = localPath(a.path, job, i, outDir);
    if (!to) continue;
    try {
      const { url } = await api('GET', `/v1/agents/${agentId}/artifacts/download?path=${encodeURIComponent(a.path)}`);
      const res = await fetch(url, { signal: AbortSignal.timeout(300_000) }); // presigned: no key is sent
      if (!res.ok) throw new Error(`받기 실패 ${res.status}`);
      const bytes = Buffer.from(await res.arrayBuffer());
      fs.mkdirSync(path.dirname(to), { recursive: true }); fs.writeFileSync(to, bytes);
    } catch (e) { // one file that cannot be had, or whose name this disk cannot hold, does not hold up the rest
      if (e.status === 401 || passing(e) || ['ENOSPC', 'EACCES', 'EPERM', 'EROFS'].includes(e.code)) throw e;
      missing.push(path.relative(path.join(outDir, `shard-${i + 1}`), to)); continue;
    }
    files++; late ||= Date.parse(a.updatedAt) > Date.parse(ended);
    if (path.basename(to) === 'result.json' && path.dirname(to) === path.join(outDir, `shard-${i + 1}`)) {
      result = parseResult('FLEET_RESULT ' + fs.readFileSync(to, 'utf8').trim(), job, i, tag);
    }
  }
  return { result, files, late, missing, listed: !none };
}

// ---------- model ----------
// Grok and Composer models draw from the plan's weekly pool; other makers' models are paid from prepaid credit from the first use.
const POOL = /^(grok|composer)-/i, CHEAP_FIRST = ['composer-2.5', 'grok-4.5', 'grok-4.6', 'grok-4.7'];
export async function pickModel(job, api) {
  if (job.model) {
    if (!POOL.test(job.model) && job.allowPaidModel === true) return { id: job.model };
    if (!POOL.test(job.model)) throw new Error(`${job.model}은 구독에 포함되지 않아 따로 결제됩니다. 그래도 쓰려면 job.json에 "allowPaidModel": true를 적습니다.`);
  }
  const { items = [], models = [] } = await api('GET', '/v1/models');
  const all = [...items, ...models].map(m => (typeof m === 'string' ? { id: m } : m)), ids = all.map(m => m.id);
  const id = job.model || CHEAP_FIRST.find(m => ids.includes(m));
  if (!id) throw new Error(`구독에 포함된 모델을 찾지 못했습니다. job.json의 model에 하나를 적습니다: ${ids.filter(m => POOL.test(m)).join(', ') || '없음'}`);
  // The default variant is the fast one, which uses up more of the plan; running a script does not need it.
  const slow = all.find(m => m.id === id)?.variants?.find(v => v.params?.some(p => p.id === 'fast' && p.value === 'false'));
  return { id, ...(slow && { params: slow.params.map(({ id: k, value }) => ({ id: k, value })) }) };
}

// ---------- run ----------
export async function run(job, { api = client(), dir = dirOf(job.name), fresh = false } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  lock(dir);
  const hash = createHash('sha256').update(JSON.stringify([job.repo, job.env, job.ref, job.command, job.items, ...(job.prompt ? [job.prompt, job.ai, job.model] : [])])).digest('hex');
  let state = load(dir);
  if (state && fresh) { fs.renameSync(path.join(dir, 'state.json'), path.join(dir, `state-${Date.now()}.json`)); aside(dir, 'out', `out-${Date.now()}`); state = null; }
  if (state && state.hash !== hash) throw new Error('작업 내용이 지난 실행과 다릅니다. 새로 시작하려면 --new를 붙이거나 name을 바꿉니다.');
  state ??= { hash, run: randomUUID().slice(0, 8), shards: job.items.map(() => ({ status: 'pending', tries: 0 })) };
  const words = v => (v == null ? null : (typeof v === 'string' ? v : JSON.stringify(v)).slice(0, 200));
  state.about = { ai: job.ai, model: job.model, items: job.items.map(words), ask: words(job.prompt ?? job.command) }; // for grok-fleet ui
  for (const s of state.shards) if (s.starting) { s.maybe = s.prior !== undefined; delete s.starting; } // cut off while starting: the request may have been sent
  const tag = s => `${state.run ?? ''}-${s.round ?? 0}`; // which run and which retry a result belongs to: a machine keeps old ones
  const keep = () => save(dir, state), outDir = path.join(dir, 'out');
  keep();
  if (job.machines) say(`웹에서 만든 기기 ${job.machines.length}대를 씁니다.`);
  const model = !job.machines && state.shards.some(s => ['pending', 'running'].includes(s.status)) ? await pickModel(Object.hasOwn(CLI, job.ai ?? '') ? { ...job, model: undefined } : job, api) : null;
  if (model) say(`모델 ${model.id}${model.params ? ` (${model.params.map(p => `${p.id}=${p.value}`).join(', ')})` : ''}`);
  let cap = job.maxParallel, full = 0;
  const running = () => state.shards.filter(s => s.status === 'running').length;
  const finish = (s, i, status, note) => { Object.assign(s, { status, note }); keep(); say(`${i + 1}/${job.items.length} ${status}${note ? ` (${note})` : ''}`); };

  const settle = s => { for (const k of ['starting', 'maybe', 'prior']) delete s[k]; };
  async function adopt(s) { s.runId = await latest(api, s.agentId); s.status = 'running'; settle(s); keep(); }
  // Machines started on the web: each takes one shard at a time and is never archived. A machine someone else is using is left alone.
  const gone = new Map(); // machine -> why it is out for this job
  const out = (id, e) => { gone.set(id, e.message); say(e.status === 404 || e.status === 410 ? `기기가 없습니다: ${id}` : `기기를 쓸 수 없어 뺍니다: ${id} (${e.message})`); };
  async function startOn(s, i) {
    if (s.maybe && s.agentId) { // was it started after all? Then that turn is ours, on the go or already over
      try {
        const now = await latest(api, s.agentId);
        if (now && now !== s.prior) { s.url = `https://cursor.com/agents/${s.agentId}`; await adopt(s); return true; }
      } catch (e) { if (e.status === 401 || passing(e)) throw e; out(s.agentId, e); s.agentId = undefined; }
      settle(s); keep();
    }
    const before = s.agentId, tried = new Set();
    for (;;) {
      const taken = new Set(state.shards.filter(x => x !== s && ['pending', 'running'].includes(x.status)).map(x => x.agentId));
      const id = before && !gone.has(before) ? before : job.machines.find(m => !taken.has(m) && !tried.has(m) && !gone.has(m));
      if (gone.size === job.machines.length) throw new Error(`쓸 수 있는 기기가 없습니다. 웹에서 새로 만들어 machines에 적습니다. (${[...gone.values()].at(-1)})`);
      if (!id) return false;
      tried.add(id); s.agentId = id;
      if (!await room(s, keep, api)) { s.agentId = before; if (id === before) return false; continue; } // it is saved in there first: if this stops here, the next start finds its own turn on this machine
      let sent = false;
      try {
        s.prior = await latest(api, id); keep(); sent = true; // what it did last, to tell a turn of ours from an older one
        const r = await api('POST', `/v1/agents/${id}/runs`, { prompt: { text: shardPrompt(job, i, tag(s)) } });
        settle(s); Object.assign(s, { runId: (r.run ?? r).id, status: 'running', url: `https://cursor.com/agents/${id}` }); keep();
        say(`${i + 1}/${job.items.length} 시작 ${s.url}`);
        return true;
      } catch (e) {
        if (e.code === 'agent_busy' && e.doubt && await latest(api, id) !== s.prior) { s.url = `https://cursor.com/agents/${id}`; await adopt(s); return true; } // our own request, repeated because its answer was lost
        delete s.starting;
        if (passing(e) && sent && e.doubt) { s.maybe = true; keep(); throw e; } // it may be working on it: never give this piece to another machine
        settle(s); s.agentId = undefined; keep();
        if (e.code === 'agent_busy') continue;
        if (!(e instanceof ApiError) || e.status === 401 || passing(e)) throw e;
        if (billing(e)) throw new Error(`Grok이 결제 문제로 거절했습니다: ${e.text}`);
        out(id, e);
      }
    }
  }
  async function start(s, i) {
    if (job.machines) return startOn(s, i);
    s.agentId ??= `bc-${randomUUID()}`; keep(); // saved first, so a crash here never makes a second agent
    if (!await room(s, keep, api)) return false;
    s.prior = null; keep();
    try {
      const r = await api('POST', '/v1/agents', {
        agentId: s.agentId, name: `${job.name} ${i + 1}/${job.items.length}`, prompt: { text: shardPrompt(job, i, tag(s)) }, autoCreatePR: false,
        model, // always named: the account default could be a separately billed model
        ...(job.env ? { env: { type: 'cloud', name: job.env } } : { repos: [{ url: job.repo, ...(job.ref && { startingRef: job.ref }) }] }),
      });
      settle(s); Object.assign(s, { runId: r.run.id, status: 'running', url: r.agent?.url }); full = 0; keep();
      say(`${i + 1}/${job.items.length} 시작 ${s.url || s.agentId}`);
      return true;
    } catch (e) {
      delete s.starting; keep();
      if (e.code === 'agent_id_conflict') { await adopt(s); return true; }
      // Money, not room: waiting does not help, and nothing here may add funds.
      if (billing(e)) throw new Error(`Grok이 결제 문제로 거절했습니다: ${e.text}\n웹(cursor.com/agents)에서 만든 기기는 그대로 쓸 수 있습니다. 그 주소를 job.json의 machines에 적습니다.`);
      if (e.status === 400 && e.code !== 'validation_error' && /concurren|at once|limit|too many|slot/i.test(`${e.code} ${e.text}`)) {
        cap = Math.max(1, running());
        if (++full > FULL_LIMIT) throw new Error(`동시 실행 자리가 계속 없습니다: ${e.message}`);
        say(`동시 실행 한도에 닿아 ${cap}대로 줄이고 기다립니다. (${String(e.text || e.message).slice(0, 300)})`);
        return false;
      }
      throw e;
    }
  }
  async function again(s, i, why) {
    if (s.tries >= job.retries) return finish(s, i, 'lost', `${why}, 재시도 ${s.tries}번`);
    s.tries++; s.prior = s.runId; s.maybe = true; keep();
    say(`${i + 1}/${job.items.length} 이어서 실행 (${why}, ${s.tries}/${job.retries})`);
    try {
      const r = await api('POST', `/v1/agents/${s.agentId}/runs`, { prompt: { text: RESUME(job, i, tag(s)) } });
      s.runId = (r.run ?? r).id; settle(s); keep();
    } catch (e) {
      if (e.code === 'agent_busy' && e.doubt) return adopt(s);
      if (e.code === 'agent_busy') { s.tries--; settle(s); keep(); return; } // someone else is using it: wait, and leave their work alone
      if (!(e instanceof ApiError) || e.status === 401 || passing(e)) { s.tries--; keep(); throw e; }
      if (job.machines) gone.set(s.agentId, e.message);
      say(`${i + 1}/${job.items.length} 기기를 다시 쓸 수 없어 다른 기기로 옮깁니다 (${e.message})`); settle(s);
      Object.assign(s, { status: 'pending', agentId: undefined, runId: undefined }); keep();
    }
  }
  async function check(s, i) {
    let r;
    try { r = await api('GET', `/v1/agents/${s.agentId}/runs/${s.runId}`); } catch (e) {
      if (!(e instanceof ApiError) || e.status === 401 || passing(e)) throw e;
      return again(s, i, e.status === 404 || e.status === 410 ? '기기 없음' : `기기 거절: ${e.message}`);
    }
    r = r.run ?? r;
    if (ACTIVE.has(r.status)) return;
    if (r.status === 'CANCELLED') return finish(s, i, 'cancelled', '웹이나 명령으로 취소됨');
    const got = await collect(api, job, i, s.agentId, outDir, tag(s), r.updatedAt);
    const said = parseResult(r.result, job, i, tag(s)), result = got.result ?? said;
    // Files still on their way: look again until result.json is there and nothing new came since the last look.
    const seen = s.late?.run === s.runId ? s.late : { run: s.runId, n: 0 };
    if (r.status === 'FINISHED' && got.listed && !/^\W*FLEET_SETUP_FAILED/m.test(r.result || '') && (!got.result || (got.missing.length && seen.n < 3) || (got.late && got.files !== seen.files)) && seen.n < LATE) {
      s.late = { ...seen, n: seen.n + 1, files: got.files }; keep();
      return true;
    }
    delete s.late;
    if (!result) {
      if (/^\W*FLEET_SETUP_FAILED/m.test(r.result || '')) return finish(s, i, 'failed', r.result.match(/FLEET_SETUP_FAILED.*/)[0]);
      return again(s, i, r.status === 'FINISHED' ? '결과 없음' : r.status);
    }
    if (result.os) learn(s.agentId, String(result.os));
    Object.assign(s, { exit: result.exit, starts: result.starts, seconds: result.seconds, files: got.files, unverified: !got.result || undefined, missing: got.missing.length ? got.missing.slice(0, 20) : undefined });
    let log = r.result || ''; try { log += '\n' + fs.readFileSync(path.join(outDir, `shard-${i + 1}`, 'log.txt'), 'utf8'); } catch {}
    const need = result.exit === 78 && log.match(/FLEET_NEEDS_LOGIN (.*)/)?.[1];
    finish(s, i, result.exit === 0 ? 'done' : 'failed', need ? `로그인 필요 — ${need}` : `종료 코드 ${result.exit}, ${result.seconds}초, 파일 ${got.files}개${got.missing.length ? `, 못 받은 파일 ${got.missing.length}개(${got.missing.slice(0, 3).join(', ')})` : ''}${got.result ? '' : ', 산출물 없이 답변만 확인'}`);
    if (!job.keepAgents && !job.machines) await api('POST', `/v1/agents/${s.agentId}/archive`).catch(e => say(`보관 실패: ${e.message}`)); // frees the slot; can be undone on the web
  }

  for (;;) {
    let late = false, waiting = false, trouble = null, fine = false; // a piece that cannot be reached for now waits for the next look; only when nothing gets through does the job stop here
    const attempt = async f => { try { const r = await f(); fine = true; return r; } catch (e) { if (!passing(e)) throw e; trouble = e; return null; } };
    for (const [i, s] of state.shards.entries()) if (s.status === 'running' && await attempt(() => check(s, i)) === true) late = true;
    for (const [i, s] of state.shards.entries()) {
      if (s.status !== 'pending') continue;
      if (running() >= cap) break;
      if (await attempt(() => start(s, i)) === false) { waiting = true; break; }
    }
    if (trouble && !fine) throw trouble;
    if (!state.shards.some(s => ['pending', 'running'].includes(s.status))) break;
    await sleep(late ? Math.min(POLL, 5000) : waiting && !job.machines ? FULL_WAIT : POLL); // a busy machine of one's own frees up any time
    if (waiting) cap = Math.min(job.maxParallel, cap + 1);
  }
  return { state, outDir };
}

export async function cancel(name, api) {
  const dir = dirOf(name), s = load(dir); if (!s) return null;
  const free = lock(dir), over = e => { if (e.status === 404 || e.status === 410 || /not_cancellable|archived|expired/.test(e.code)) return null; throw e; }; // nothing is running there any more
  const stop = (id, run) => api('POST', `/v1/agents/${id}/runs/${run}/cancel`).catch(over); let first = null;
  try {
    for (const x of s.shards) {
      if (!['running', 'pending'].includes(x.status)) continue;
      try { // a machine that does not answer keeps its piece as it was; the others are stopped all the same
        if (x.status === 'running') await stop(x.agentId, x.runId);
        if (x.agentId && x.prior !== undefined && (x.starting || x.maybe)) for (let n = 0; n < 5; n++) { // a request was on its way when the work was cut off: its turn shows up a moment later
          const now = await latest(api, x.agentId).catch(over);
          if (now && now !== x.prior) { await stop(x.agentId, now); break; }
          await sleep(Math.min(POLL, 1000));
        }
        x.status = 'cancelled'; for (const k of ['starting', 'maybe', 'prior']) delete x[k];
      } catch (e) { first ??= e; }
      save(dir, s);
    }
  } finally { free(); } // the app lives on after this: it must be able to start the job again
  if (first) throw first;
  return s;
}
// What an earlier round brought is kept, but out of the way: it must not pass for the new answer.
function aside(dir, from, to) { const at = path.join(dir, 'old'); if (!fs.existsSync(path.join(dir, from))) return; fs.mkdirSync(at, { recursive: true }); fs.renameSync(path.join(dir, from), path.join(at, to)); }
export function retry(name) { // the pieces that did not make it wait for another go
  const dir = dirOf(name), s = load(dir); if (!s) return null;
  if (alive(path.join(dir, 'lock'))) throw new Error('일하는 중입니다. 끝난 뒤에 다시 시킵니다.');
  s.shards = s.shards.map((x, i) => {
    if (!['failed', 'lost', 'cancelled'].includes(x.status)) return x;
    aside(dir, `out/shard-${i + 1}`, `shard-${i + 1}-${x.round ?? 0}-${Date.now()}`); return { status: 'pending', tries: 0, round: (x.round ?? 0) + 1 };
  });
  save(dir, s); return s;
}
function table(state) {
  const count = {};
  state.shards.forEach((s, i) => {
    count[s.status] = (count[s.status] || 0) + 1;
    console.log(`${String(i + 1).padStart(3)}  ${s.status.padEnd(9)} ${s.note || ''} ${s.url || s.agentId || ''}`);
  });
  console.log(Object.entries(count).map(([k, v]) => `${k} ${v}`).join(', '));
}

// ---------- sign-in for the AI on the machines ----------
// The value goes from the person's keyboard straight into their own Grok secrets: never an argument, a file, a log or the screen.
const SECRET = {
  claude: { name: 'CLAUDE_CODE_OAUTH_TOKEN', make: ['claude', 'setup-token'], ask: 'Claude 토큰을',
    refuse: v => v.startsWith('sk-ant-api') && 'API 키입니다. 쓴 만큼 요금이 나가므로 넣지 않았습니다. claude setup-token이 보여 준 값을 넣어 주세요.' },
  gemini: { name: 'GEMINI_API_KEY', ask: 'Gemini API 키를' },
};
function hidden(question) {
  return new Promise(done => {
    const tty = process.stdin; let v = '', timer;
    const end = x => { clearTimeout(timer); tty.off('data', on); tty.setRawMode(false); tty.pause(); process.stderr.write('\n'); done(x); };
    // A long token copied from a narrow window comes with line breaks in it, so Enter counts only when nothing follows it.
    const on = d => {
      clearTimeout(timer);
      for (const c of d) {
        if (c === '\x03' || c === '\x04') return end(null);
        if (c === '\x7f' || c === '\b') v = v.slice(0, -1);
        else if (c === '\r' || c === '\n') { clearTimeout(timer); timer = setTimeout(() => end(v), 300); } else v += c;
      }
    };
    tty.setEncoding('utf8'); tty.setRawMode(true); tty.on('data', on); tty.resume(); process.stderr.write(question);
  });
}
// The token as it was printed: colours and cursor moves out, and a line that was cut at the edge of the window joined again.
export function tokenIn(text) {
  const flat = text.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '').replace(/\x1b\[(\d*)[BE]/g, (_, n) => '\n'.repeat(Math.min(Number(n) || 1, 9)))
    .replace(/\x1b\[\d*;?\d*[Hf]/g, '\n').replace(/\x1b\[\d*[GC]/g, ' ').replace(/\x1b\[[0-?]*[ -/]*[@-~]|\r/g, '');
  const at = flat.lastIndexOf('sk-ant-oat'); if (at < 0) return null;
  const [first, ...rest] = flat.slice(at).split('\n').map(l => l.trim()); let v = first;
  for (const l of rest) { if (!/^[\w-]+$/.test(l)) break; v += l; }
  return /^sk-ant-oat\d\d-[\w-]{80,200}$/.test(v) ? v : null;
}
// Runs the sign-in in a terminal of its own and takes the token out of what it prints, so nobody has to find and copy it, and it never shows.
export const signIn = (make, env, { stdin = 'inherit', signal, show = t => process.stdout.write(t) } = {}) => new Promise(done => {
  // The Mac app has no terminal to lend, and `script` refuses to start without one: expect makes one, wide enough for a token.
  const p = stdin === 'inherit' ? spawn('script', process.platform === 'linux' ? ['-qec', make.join(' '), '/dev/null'] : ['-q', '/dev/null', ...make], { stdio: ['inherit', 'pipe', 'inherit'], env })
    : spawn('/usr/bin/expect', ['-c', `set timeout -1; set stty_init "columns 200 rows 50"; spawn -noecho ${make.join(' ')}; expect eof; exit [lindex [wait] 3]`], { stdio: ['ignore', 'pipe', 'inherit'], env });
  let all = '', shown = 0; signal?.addEventListener('abort', () => p.kill('SIGHUP'));
  p.stdout.setEncoding('utf8').on('data', d => {
    all += d;
    const at = all.indexOf('sk-ant-'), tail = all.match(/s(k(-(a(n(t)?)?)?)?)?$/)?.[0].length ?? 0, to = at >= 0 ? at : all.length - tail;
    if (to > shown) { show(all.slice(shown, to)); shown = to; }
  });
  p.on('error', error => done({ error }));
  p.on('close', status => { if (!all.includes('sk-ant-')) show(all.slice(shown)); done({ status, token: status ? null : tokenIn(all), rest: all.slice(shown) }); });
});
const refused = (s, e) => { throw new Error({ personal_secrets_disabled: '이 계정은 개인 Secrets를 쓸 수 없게 되어 있습니다.', secret_name_ambiguous: `${s.name}이 여러 개 있습니다. 웹의 Secrets 화면에서 하나만 남겨 주세요.` }[e.code] ?? `Secrets에 넣지 못했습니다(${e.status ?? '연결 안 됨'}${e.code ? ` ${e.code}` : ''}).`); };
// Throws, with the reason and never the value, when it is not one to put in.
export async function putSecret(ai, raw, api) {
  const s = SECRET[ai], v = String(raw ?? '').replace(/\x1b\[20[01]~/g, '').replace(/\s/g, ''), bad = m => { throw new Error(m); };
  if (!v) bad('값이 비어 있습니다. 넣지 않았습니다.');
  if (!/^[\x21-\x7e]{20,4096}$/.test(v)) bad('토큰처럼 보이지 않는 값입니다. 넣지 않았습니다.');
  const no = s.refuse?.(v); if (no) bad(no);
  await api('PUT', `/v1/me/secrets/${s.name}`, { value: v }).catch(e => refused(s, e));
  return { name: s.name, length: v.length };
}
async function login(ai, flags, api) {
  if (BUILT_IN.has(ai)) return console.log('기기의 에이전트가 하므로 로그인이 필요 없습니다.');
  if (ai === 'codex') return console.log('Codex는 기기마다 로그인합니다. 기기의 웹 터미널에서 codex login --device-auth를 실행해 주세요.');
  const s = Object.hasOwn(SECRET, ai) ? SECRET[ai] : die(`로그인할 AI를 적습니다: ${Object.keys(CLI).join('·')}`), at = `/v1/me/secrets/${s.name}`;
  const fail = e => refused(s, e);
  await api('GET', '/v1/me'); // what can refuse is asked before the person signs in
  if (flags.includes('--remove')) return api('DELETE', at).then(() => console.log(`지웠습니다: ${s.name}`), e => (e.status === 404 ? console.log('넣은 값이 없습니다.') : fail(e)));
  let v;
  if (process.stdin.isTTY) {
    if (s.make && !flags.includes('--paste')) {
      const { GROK_BUILD_API_KEY, GROK_BUILD_BASE_URL, ...env } = process.env;
      console.log(`${s.make.join(' ')}을 실행합니다. 브라우저에서 로그인하고 허용을 누르면 값이 저절로 들어갑니다.\n`);
      let r = await signIn(s.make, env);
      if (r.error) r = spawnSync(s.make[0], s.make.slice(1), { stdio: 'inherit', env }); // no `script` here: the person copies the value
      if (r.error || r.status) die(`\n${s.make.join(' ')}이 끝나지 않아 아무것도 넣지 않았습니다. 값이 이미 있으면 grok-fleet login ${ai} --paste`);
      if (r.token) { v = r.token; console.log('\n로그인됐습니다. 값을 받았습니다(화면에는 보이지 않습니다).'); } else if (r.rest?.includes('sk-ant-')) process.stdout.write(r.rest);
    }
    v ??= await hidden(`\n${s.ask} 붙여넣고 Enter를 누릅니다(화면에 보이지 않습니다): `) ?? die('그만두었습니다. 넣지 않았습니다.');
  } else { v = ''; for await (const d of process.stdin) v += d; }
  const { name, length } = await putSecret(ai, v, api).catch(e => die(e.message));
  console.log(`넣었습니다: ${name} (${length}자). 새로 켜는 기기부터 쓰입니다. 켜 둔 기기에서 「로그인 필요」가 나오면 웹에서 새 기기를 켜 주세요.`);
}

// ---------- first-time setup ----------
export const webMachines = async api => ((await api('GET', '/v1/agents?limit=20')).items ?? []).filter(a => a.status !== 'ARCHIVED' && machineId(a.id));
const KEY = () => path.join(ROOT, 'key');
export const savedKey = () => { try { return fs.readFileSync(KEY(), 'utf8').trim(); } catch { return ''; } };
const viaMya = (args, stdio) => spawnSync('mya-secret', ['run', '--', ...args], { stdio, env: { ...process.env, GROK_BUILD_API_KEY: 'mya://Grok%20Build' } });
// A busy computer can make Mya's tool fall over before it answers; only "no such key" is an answer.
function askMya() { let r; for (let n = 0; n < 4; n++) { r = viaMya(['true'], ['ignore', 'ignore', 'pipe']); r.stderr = String(r.stderr ?? ''); if (r.error || !r.status || /LOCAL_REF_NOT_FOUND/.test(r.stderr)) break; } return r; }
export const labelOk = l => /^[a-z0-9-]{1,20}$/.test(l ?? '') && l !== 'all';
const LABEL = '이름은 linux, mac처럼 소문자·숫자·하이픈으로 적습니다(all은 전부를 뜻합니다).';
export function remember(list) { fs.mkdirSync(ROOT, { recursive: true, mode: 0o700 }); fs.writeFileSync(SAVED(), JSON.stringify(list, null, 1)); }
const KEY_HOW = `https://grok.com/dashboard/api-keys 를 열고, 「Create API key」 버튼 옆의 ▾ → 「Grok Build key」로 만듭니다.
   그냥 「Create API key」로 만든 키는 쓸 수 없습니다.`;
const MACHINE_HOW = `https://cursor.com/agents 에서 저장소와 기기(Ubuntu·macOS)를 고르고, 모델을 Grok 또는 Composer로 바꾼 뒤
   「uname -a만 실행해 줘」처럼 짧은 말을 보내면 기기가 켜집니다. 다른 회사 모델은 따로 결제됩니다.`;
// In a terminal it asks. Without one (an AI runs it) it only says what is left, so nobody types a key into a chat.
async function setup() {
  const tty = process.stdin.isTTY && process.stdout.isTTY, clean = v => String(v ?? '').replace(/[\x00-\x1f\x7f-\x9f]/g, '').slice(0, 60);
  const ask = async q => { const rl = createInterface({ input: process.stdin, output: process.stdout }); try { return (await rl.question(q)).trim(); } finally { rl.close(); } };
  console.log('1. 키');
  if (!process.env.GROK_BUILD_API_KEY) {
    console.log(`   ${KEY_HOW}`);
    if (!tty) { console.log('   남음: 사용자가 자기 터미널에서 grok-fleet setup을 실행해 키를 넣습니다.'); return 1; }
    const v = (await hidden('   키를 붙여넣고 Enter를 누릅니다(화면에 보이지 않습니다): ') ?? die('그만두었습니다. 저장하지 않았습니다.')).replace(/\x1b\[20[01]~/g, '').replace(/\s/g, '');
    if (!/^[\x21-\x7e]{10,4096}$/.test(v)) die('   키처럼 보이지 않는 값입니다. 저장하지 않았습니다.');
    await client(undefined, v)('GET', '/v1/me').catch(e => die(e.status === 401 || e.status === 403 ? `   맞지 않는 키입니다. 저장하지 않았습니다.\n   ${KEY_HOW}` : `   확인하지 못해 저장하지 않았습니다: ${e.message}`));
    fs.mkdirSync(ROOT, { recursive: true, mode: 0o700 }); fs.rmSync(KEY(), { force: true }); fs.writeFileSync(KEY(), `${v}\n`, { mode: 0o600, flag: 'wx' });
    process.env.GROK_BUILD_API_KEY = v;
    console.log(`   저장했습니다: ${KEY()} (이 컴퓨터의 내 계정만 읽습니다. 지우려면 이 파일을 지웁니다)`);
  } else {
    await client()('GET', '/v1/me').catch(e => die(e.status === 401 || e.status === 403 ? `   맞지 않는 키입니다. 새로 만들어 바꿉니다.\n   ${KEY_HOW}${savedKey() ? `\n   지금 키 지우기: ${KEY()} 파일을 지우고 grok-fleet setup` : ''}` : `   연결하지 못했습니다: ${e.message}`));
    console.log('   있습니다. 연결됐습니다.');
  }
  const api = client();
  console.log('2. 기기');
  if (!saved().length) {
    const found = (await webMachines(api)).slice(0, 10);
    if (!found.length) { console.log(`   남음: 켜 둔 기기가 없습니다. ${MACHINE_HOW}\n   그다음 grok-fleet setup을 다시 실행합니다.`); return 1; }
    console.log('   웹에 켜 둔 기기입니다. 고른 기기의 대화에 작업이 이어 붙으므로, 하던 일이 있는 기기는 고르지 않습니다.');
    found.forEach((a, i) => console.log(`   ${i + 1}) ${clean(a.name) || '이름 없음'} · ${clean(a.createdAt).slice(0, 10)} · https://cursor.com/agents/${a.id}`));
    if (!tty) { console.log('   남음: 쓸 기기를 사용자에게 묻고 grok-fleet machines add 주소 이름(mac·linux)으로 저장합니다.'); return 1; }
    const pick = [...new Set((await ask('   쓸 기기 번호(여러 개는 쉼표로, 새로 만들려면 그냥 Enter): ')).split(/[\s,]+/).filter(Boolean).map(Number))].filter(n => found[n - 1]);
    const list = [];
    for (const n of pick) {
      let label; while (!labelOk(label = await ask(`   ${n}번 기기의 이름(mac 또는 linux): `))) console.log(`   ${LABEL}`);
      list.push({ id: found[n - 1].id, label });
    }
    if (!list.length) { console.log(`   남음: ${MACHINE_HOW}\n   그다음 grok-fleet setup을 다시 실행합니다.`); return 1; }
    remember(list);
  }
  console.log(saved().map(m => `   ${m.label.padEnd(8)} https://cursor.com/agents/${m.id}`).join('\n'));
  console.log(`3. 끝났습니다. 쓰는 AI에게 「그록에 나눠서 돌려 줘」라고 말하면 됩니다.
   기기 더하기: grok-fleet machines add 주소 이름
   Claude로 일을 시키려면(선택): grok-fleet login claude`);
  return 0;
}

// The page runs on its own, so closing the terminal does not close it.
async function openUi(flags) {
  const { running } = await import('./ui.mjs'), stop = p => { try { process.kill(p.pid); } catch {} };
  let on = await running(ROOT);
  if (flags.includes('--stop')) { if (on) stop(on); return console.log(on ? '화면을 껐습니다.' : '켜진 화면이 없습니다.'); }
  if (on && !on.fresh) { stop(on); for (let n = 0; n < 20 && await running(ROOT); n++) await sleep(100); on = null; }
  if (!on) {
    fs.mkdirSync(ROOT, { recursive: true, mode: 0o700 });
    const log = path.join(ROOT, 'ui.log'), out = fs.openSync(log, 'w', 0o600);
    const p = spawn(process.execPath, [fileURLToPath(import.meta.url), 'ui', '--here'], { detached: true, stdio: ['ignore', out, out], cwd: os.homedir() }); let ended = false;
    p.on('exit', () => { ended = true; }); p.unref();
    for (let n = 0; n < 150 && !ended && !(on = await running(ROOT)); n++) await sleep(100);
    if (!on) die(`화면을 켜지 못했습니다.\n${fs.readFileSync(log, 'utf8').trim()}`);
  }
  console.log(`${on.url}\n터미널을 닫아도 켜져 있습니다. 끄기: grok-fleet ui --stop`);
  if (!flags.includes('--no-open')) spawn(...{ darwin: ['open'], win32: ['explorer.exe'] }[process.platform] ?? ['xdg-open'], [on.url], { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
}

const HELP = `grok-fleet setup                 처음 한 번: 키와 기기를 차례로 준비합니다
grok-fleet check                 키와 연결을 확인합니다
grok-fleet plan   job.json       보낼 내용만 보여 줍니다(실행 안 함)
grok-fleet run    job.json       나눠서 실행합니다. 멈췄으면 같은 명령으로 이어집니다
                  [--new] 처음부터  [--retry] 실패한 조각만 다시
grok-fleet machines [add 주소 이름 | remove 주소]   저장한 웹 기기를 봅니다
grok-fleet limit [1-8]           한 번에 일하는 기기 수를 보거나 바꿉니다(처음 값 4)
grok-fleet login  claude|gemini   기기에서 쓸 로그인 값을 그록 Secrets에 넣습니다(화면에 안 보임)
                  [--paste] 이미 받은 값 넣기  [--remove] 지우기
grok-fleet ui                    기기와 작업을 화면으로 보고, 눌러서 그 기기로 들어갑니다
                  [--no-open] 주소만 보여 주기  [--stop] 끄기
grok-fleet status 이름           지금 상태를 보여 줍니다
grok-fleet cancel 이름           돌고 있는 클라우드 작업을 멈춥니다`;

async function main([cmd, arg, ...flags]) {
  if (process.env.GROK_BUILD_API_KEY && process.env.GROK_FLEET_MARK) { fs.rmSync(process.env.GROK_FLEET_MARK, { force: true }); delete process.env.GROK_FLEET_MARK; }
  if (cmd === 'plan') {
    const job = readJob(arg);
    console.log(`조각 ${job.items.length}개, 동시에 최대 ${Math.min(job.maxParallel, limit())}대\n`);
    if (job.prompt) console.log(`일할 AI: ${job.ai}${job.model ? `, 모델 ${job.model}` : ''}`);
    job.items.forEach((_, i) => console.log(`${i + 1}: ${job.prompt ? shardText(job, i) : shardCommand(job, i)}`));
    return console.log(`\n--- 첫 조각에 보내는 글 ---\n${shardPrompt(job, 0)}`);
  }
  if (cmd === 'limit') { const n = arg === undefined ? limit() : setLimit(Number(arg)); return console.log(`이 컴퓨터에서 시킨 일을 모두 합쳐 한 번에 ${n}대까지 일합니다(맥은 ${EACH.mac}대, 윈도우는 ${EACH.windows}대까지). 나머지는 차례를 기다립니다.`); }
  if (cmd === 'status') { const s = load(dirOf(arg || '')); return s ? table(s) : die('그런 작업이 없습니다.'); }
  if (cmd === 'machines' && arg) {
    const id = machineId(flags[0] ?? '') ?? die('기기 주소(https://cursor.com/agents/bc-…)를 적습니다.'), rest = saved().filter(m => m.id !== id);
    if (arg === 'add') { if (!labelOk(flags[1])) die(LABEL); rest.push({ id, label: flags[1] }); } else if (arg !== 'remove') return console.log(HELP);
    remember(rest);
    return console.log(rest.map(m => `${m.label.padEnd(8)} https://cursor.com/agents/${m.id}`).join('\n') || '저장한 기기가 없습니다.');
  }
  if (!['setup', 'check', 'ui', 'run', 'cancel', 'machines', 'login'].includes(cmd) || (['run', 'cancel', 'login'].includes(cmd) && !arg)) return console.log(HELP);
  if (cmd === 'ui' && arg !== '--here') return openUi([arg, ...flags]);
  if (!process.env.GROK_BUILD_API_KEY) {
    const key = savedKey(), mya = key ? null : askMya();
    if (key) process.env.GROK_BUILD_API_KEY = key;
    else if (mya.error) { if (cmd !== 'setup') die('키가 없습니다. 터미널에서 grok-fleet setup을 실행합니다.'); } // no Mya on this computer: setup asks for the key itself
    else if (mya.status && !/LOCAL_REF_NOT_FOUND/.test(mya.stderr)) die(`Mya에서 키를 가져오지 못했습니다. 잠시 뒤 다시 실행합니다. (${mya.stderr.match(/^(?:Error: )?[A-Z][\w :-]{3,80}$/m)?.[0] ?? `종료 코드 ${mya.status}`})`);
    else if (mya.status) die(`키가 없습니다.\n${KEY_HOW}\n만든 키는 Mya에 「Grok Build」 이름, 사이트 https://api.cursor.com 으로 저장합니다. 터미널에서는 mya-add --key "Grok Build" api.cursor.com\n그다음 grok-fleet setup을 다시 실행합니다.`);
    else {
      // The mark goes away once this program has started under Mya. Still there: Mya's tool fell over before that, so nothing ran yet and it is safe to go again.
      const mark = path.join(os.tmpdir(), `grok-fleet-${randomUUID()}`); process.env.GROK_FLEET_MARK = mark; let r;
      for (let n = 0; n < 3; n++) { fs.writeFileSync(mark, ''); r = viaMya([process.execPath, fileURLToPath(import.meta.url), ...process.argv.slice(2)], 'inherit'); if (!fs.existsSync(mark)) break; }
      fs.rmSync(mark, { force: true }); process.exit(r.status ?? 1);
    }
  }
  if (cmd === 'setup') process.exit(await setup());
  const api = client();
  if (cmd === 'check') { await api('GET', '/v1/me'); return console.log('연결됐습니다.'); }
  if (cmd === 'ui') return void await (await import('./ui.mjs')).serve({ root: ROOT, saved, api, port: Number(process.env.GROK_FLEET_UI_PORT ?? 4765) });
  if (cmd === 'login') return login(arg, flags, api);
  if (cmd === 'machines') {
    for (const m of saved()) {
      const a = await api('GET', `/v1/agents/${m.id}`).catch(e => ({ status: e.status === 404 ? '없음' : e.message }));
      console.log(`${m.label.padEnd(8)} ${((a.agent ?? a).status ?? '?').padEnd(8)} https://cursor.com/agents/${m.id}`);
    }
    return saved().length ? undefined : console.log('저장한 기기가 없습니다. 웹에서 만든 뒤 grok-fleet machines add 주소 이름');
  }
  if (cmd === 'cancel') {
    return table(await cancel(arg, api) ?? die('그런 작업이 없습니다.'));
  }
  const job = readJob(arg);
  if (flags.includes('--retry')) {
    if (!retry(job.name)) die('다시 할 작업이 없습니다.');
  }
  const { state, outDir } = await run(job, { api, fresh: flags.includes('--new') });
  table(state);
  console.log(`결과: ${outDir}`);
  process.exit(state.shards.every(s => s.status === 'done') ? 0 : 1);
}
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2)).catch(e => die(`실패: ${e.message}`));
