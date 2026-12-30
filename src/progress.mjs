// What a machine is doing right now, from the live feed Grok keeps for each run. The feed carries whole commands, file contents and the AI's words,
// and any of those may hold a secret: nothing of it is kept or passed on but fixed words, a file's name, and the name of a program with its subcommand.
import fs from 'node:fs';
import path from 'node:path';

const READY = '일할 준비를 하는 중', THINK = '다음 할 일을 생각하는 중', FETCH = '답을 가져오는 중', WRITE = '답을 정리하는 중', LOOK = '파일을 찾아보는 중';
const own = ai => ['grok', 'cursor'].includes(ai), WHO = { claude: 'Claude', codex: 'Codex', gemini: 'Gemini' };
const fileOf = p => { const n = String(p ?? '').split(/[\\/]/).at(-1).replace(/[^\p{L}\p{N}._ ()+@-]/gu, ''); return n.length > 28 ? `${n.slice(0, 16)}…${n.slice(-10)}` : n; };

// `npm run build`, never what follows it: after the program comes one plain word, and a second only where the first says there is one.
const PROGRAMS = new Set('npm pnpm yarn npx bun git cargo go docker make swift xcodebuild xcrun gradle gradlew mvn dotnet pip pip3 brew apt apt-get uv bundle rake composer tsc eslint vitest jest playwright pytest node python python3 deno ruby php curl wget winget choco'.split(' '));
const SHOWS = new Set('ls cat head tail find grep rg tree wc sed awk dir type file stat du'.split(' ')), PLAIN = /^[a-z][a-z:-]{0,19}$/;
export function brief(command) {
  const said = String(command).replace(/<<-?\s*['"]?(\w+)['"]?[\s\S]*?\n\s*\1(?=\n|$)/g, '').replace(/"(?:\\.|[^"\\])*"|'[^']*'/g, '""'); // what is written into a file or said in quotes is not run
  for (const part of said.split(/&&|\|\||[;|\n]/)) {
    const words = part.trim().split(/\s+/); while (/^(\w+=.*|sudo|time|env|nohup|do|then|else|if|while|!)$/.test(words[0] ?? '')) words.shift();
    const program = (words[0] ?? '').split(/[\\/]/).at(-1).replace(/\.(exe|cmd)$/, ''); if (SHOWS.has(program) && !part.includes('>')) return ''; if (!PROGRAMS.has(program)) continue;
    const [a, b] = words.slice(1); if (/^(node|python3?|deno|ruby|php)$/.test(program)) return /^[\w./\\-]{1,80}\.(m?[jt]s|cjs|py|rb|php)$/.test(a ?? '') ? `${program} ${fileOf(a)}` : program;
    return [program, ...(PLAIN.test(a ?? '') ? [a, ...(/^(run|exec)$/.test(a) && PLAIN.test(b ?? '') ? [b] : [])] : [])].join(' ');
  }
  return null;
}
const runs = c => /\bbash\s+\S*\.fleet[\\/]\S+\.sh(?!["']?\s+begin)/.test(c), bare = c => c.replace(/<<'(FLEET_SCRIPT_END_*)'[\s\S]*?\n\1(?=\n|$)/g, ''); // the script itself is written with one of these
// One tool the machine's agent uses, in the words the page shows. null: says nothing new.
export function wordsFor(ai, name, args) {
  const c = typeof args?.command === 'string' ? args.command : null, file = args?.path ?? args?.file_path ?? args?.targetFile, ours = /\.fleet[\\/]/.test(`${c ?? ''}${file ?? ''}`) || /FLEET_/.test(c ?? '');
  if (!own(ai)) return c === null ? null : runs(bare(c)) ? (WHO[ai] ? `${WHO[ai]}가 일하는 중` : '명령을 실행하는 중') : null; // the agent only starts it and waits
  if (/^(run_)?(terminal|shell|bash)/.test(name)) {
    if (c === null) return null; if (ours) return runs(bare(c)) || !/<<'FLEET_SCRIPT_END|\sbegin\b|sha(sum|256sum)/.test(c) ? WRITE : READY;
    const b = brief(c); return b ? `${b} 실행하는 중` : b === '' ? LOOK : '명령을 실행하는 중';
  }
  if (/^web|fetch/.test(name)) return '웹에서 찾아보는 중';
  if (/^(edit|write|search_replace|apply_patch|create|delete)/.test(name)) return ours ? WRITE : fileOf(file) ? `${fileOf(file)} 고치는 중` : '파일을 고치는 중';
  if (/^(read|view|open)/.test(name)) return ours ? null : fileOf(file) ? `${fileOf(file)} 읽는 중` : LOOK;
  return /search|grep|glob|list|find/.test(name) ? LOOK : null;
}

// The steps of one run. `take` is given each event, `now` says the step it is on and since when.
export function steps(ai, clock = Date.now) {
  const open = new Map(); let step = null, ended = null, over = false;
  return {
    take(event, data, at = clock()) {
      if (event === 'status' && data.status && !/^(CREATING|RUNNING|WAITING_FOR_BACKGROUND_WORK)$/.test(data.status)) { if (!over) step = { text: FETCH, at }; over = true; return; }
      step ??= { text: READY, at }; if (event !== 'tool_call' || !data.callId || over) return;
      if (data.status === 'completed') { open.delete(data.callId); if (!open.size) ended = at; return; }
      const said = wordsFor(ai, String(data.name ?? ''), data.args), was = open.get(data.callId); ended = null;
      if (said === null) { if (!was) open.set(data.callId, null); return; } // waiting for something started earlier: that is still what it does
      if (said !== was) { open.set(data.callId, said); if (said !== step.text) step = { text: said, at }; }
    },
    now: () => (!over && own(ai) && step && ended && clock() - ended > 4000 ? { text: THINK, at: ended } : step),
    get over() { return over; },
  };
}

// Follows the runs that are on, one feed for each, for as long as someone looks.
export function follow({ base, key, root, get = fetch, clock = Date.now, quiet = 60_000 }) {
  const runs = new Map(); let looked = clock();
  const drop = r => r.stop?.abort();
  async function read(r) {
    const stop = r.stop = new AbortController(), again = ms => { r.next = clock() + ms; r.wait = Math.min(r.wait * 2, 60_000); };
    try {
      const res = await get(`${base.replace(/\/$/, '')}/v1/agents/${r.machine}/runs/${r.run}/stream`, { headers: { Authorization: `Bearer ${key}`, Accept: 'text/event-stream', ...(r.last && { 'Last-Event-ID': r.last }) }, signal: stop.signal });
      if (!res.ok) { await res.body?.cancel(); if ((res.status === 400 || res.status === 410) && r.last) { r.last = null; r.steps = steps(r.ai, clock); return again(0); } if (res.status !== 429 && res.status < 500) r.next = Infinity; return again(r.next === Infinity ? Infinity : r.wait); }
      let text = ''; const dec = new TextDecoder();
      for await (const part of res.body) {
        text = (text + dec.decode(part, { stream: true })).replaceAll('\r\n', '\n'); let end; if (text.length > 8e6) throw new Error('too long');
        while ((end = text.indexOf('\n\n')) >= 0) {
          const block = text.slice(0, end), of = k => block.match(new RegExp(`^${k}: ?(.*)$`, 'm'))?.[1]; text = text.slice(end + 2); r.wait = 2000;
          const id = of('id'), event = of('event'); let data = {}; if (id) r.last = id; if (event !== 'tool_call' && event !== 'status' && event !== 'assistant' && event !== 'thinking') continue;
          try { data = JSON.parse(of('data') ?? '{}') ?? {}; } catch { continue; }
          const ms = Number(id?.match(/^(\d{13})-/)?.[1]); r.steps.take(event, data, ms > clock() - 7 * 86_400_000 && ms <= clock() ? ms : clock()); // its number is a time today; when it stops being one, now will do
        }
      }
      again(r.wait);
    } catch { again(r.wait); } finally { if (r.stop === stop) r.stop = null; }
  }
  const timer = setInterval(() => { if (clock() - looked > quiet) for (const r of runs.values()) drop(r); }, Math.min(quiet, 20_000)); timer.unref?.();
  return {
    // `list`: [{ machine, job, piece, ai }] as they are on now. Answers what is known this moment, and never waits for Grok.
    look(list) {
      looked = clock(); const on = new Set(), said = new Map();
      for (const x of list) {
        let p; try { p = JSON.parse(fs.readFileSync(path.join(root, x.job, 'state.json'), 'utf8')).shards[x.piece - 1]; } catch {}
        if (p?.status !== 'running' || !p.runId || p.agentId !== x.machine || !/^[\w-]+$/.test(p.runId)) continue;
        const k = `${x.machine} ${p.runId}`; on.add(k); let r = runs.get(k); if (!r) runs.set(k, r = { machine: x.machine, run: p.runId, ai: x.ai, steps: steps(x.ai, clock), last: null, next: 0, wait: 2000, stop: null });
        if (!r.stop && !r.steps.over && clock() >= r.next) read(r);
        const now = r.steps.now(); if (now) said.set(x.machine, now);
      }
      for (const [k, r] of runs) if (!on.has(k)) { drop(r); runs.delete(k); }
      return said;
    },
    stop() { clearInterval(timer); for (const r of runs.values()) drop(r); runs.clear(); },
  };
}
