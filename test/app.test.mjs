import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os';
import path from 'node:path';
import { chrome, grok, launch, ready, tmp, wait, GOOD, M, MAC, WIN } from './drive.mjs';
const everyFile = d => fs.readdirSync(d, { recursive: true, withFileTypes: true }).filter(f => f.isFile()).map(f => path.join(f.parentPath, f.name));
const holds = (d, v) => everyFile(d).filter(f => { try { return fs.readFileSync(f).includes(v); } catch { return false; } });

test('first start: a wrong key is refused, the right one is sealed, machines are picked; a job is split and its answers show', async t => {
  const g = await grok(t), dir = tmp(t), a = await launch(t, { dir, base: g.base });
  await a.says('Grok 키를 넣어 주세요'); await a.fill('input[type=password]', 'WRONG-KEY-000000'); await a.press('다음'); await a.says('키가 맞지 않아요'); assert.deepEqual(fs.readdirSync(a.data).filter(f => f === 'key.bin'), []);
  await ready(t, a);
  if (!WIN) assert.equal(fs.statSync(path.join(a.data, 'key.bin')).mode & 0o777, 0o600); assert.deepEqual(holds(dir, GOOD), [], 'the key is nowhere in plain text'); assert.ok(!(await a.js('return document.documentElement.outerHTML')).includes(GOOD));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(a.root, 'machines.json'))).map(m => m.label), ['mac', 'mac']);

  await a.press('일 시키기'); await a.fill('dialog textarea', '이 파일의 버그를 찾아 줘'); await a.says('mac 1에서 해요'); await a.press('한 가지 일을 여러 대에 나누기'); await a.says('나눌 목록을 한 줄에 하나씩'); await a.fill('dialog textarea[aria-label="나눌 목록"]', 'a.ts\nb.ts\nc.ts\nc.ts\n'); await a.says('3개로 나눠서 2대가 해요'); await a.press('시작');
  await a.says('이 파일의 버그를 찾아 줘'); await a.says(/끝남 · 방금/); await a.says('답: 이 파일의 버그를 찾아 줘\n\n이번에 맡은 것: c.ts');
  assert.equal(g.seen.posts, 3); const [name] = fs.readdirSync(a.root).filter(n => n.startsWith('app-')); if (!WIN) assert.equal(fs.statSync(path.join(a.root, name, 'job.json')).mode & 0o777, 0o600);
  assert.ok(!fs.existsSync(path.join(a.root, name, 'lock')), 'the job lets go of its lock');
  assert.deepEqual(holds(dir, GOOD), []); assert.deepEqual(a.errors, []);
});

test('closing the app in the middle: the next start goes on from there and sends nothing twice; stopping and trying again', async t => {
  let bad = true; const g = await grok(t, { ms: 2500, exit: () => (bad ? 1 : 0) }), dir = tmp(t); let a = await launch(t, { dir, base: g.base }); await ready(t, a);
  await a.press('일 시키기'); await a.fill('dialog textarea', '오래 걸리는 일'); await a.press('시작'); await a.says(/^하는 중 · |^기다리는 중 · /m); for (let n = 0; n < 50 && !g.seen.posts; n++) await wait(50); await a.quit();
  a = await launch(t, { dir, base: g.base }); await a.says('오래 걸리는 일'); await a.says(/실패 · /); assert.equal(g.seen.posts, 1);
  bad = false; await a.js("document.querySelector('.jobs summary').click()"); await a.press('못 한 것만 다시'); await a.says(/^끝남 · /m); assert.equal(g.seen.posts, 2);
  await a.press('일 시키기'); await a.fill('dialog textarea', '멈출 일'); await a.press('시작'); await a.says('멈출 일'); for (let n = 0; n < 50 && g.seen.posts < 3; n++) await wait(50); await wait(300); await a.press('멈추기'); await a.says('취소됨 · '); assert.equal(g.seen.cancels, 1);
  assert.deepEqual(a.errors, []);
});

test('a key kept in Mya: only its one-time token is used, and a new one is asked for when it ends', MAC, async t => {
  const g = await grok(t, { token: 'one-time' }), dir = tmp(t), mya = path.join(dir, 'mya-secret'), n = path.join(dir, 'n');
  fs.writeFileSync(mya, `#!/bin/sh\n[ "$GROK_BUILD_API_KEY" = 'mya://Grok%20Build' ] || exit 9\necho $$ >> ${n}\n[ $(wc -l < ${n}) = 1 ] && { echo 'Error: write EPIPE' >&2; exit 1; }\nshift 2; GROK_BUILD_API_KEY=one-time GROK_BUILD_BASE_URL=${g.base} exec "$@"\n`, { mode: 0o755 });
  const a = await launch(t, { dir, base: 'http://127.0.0.1:9', env: { GROK_FLEET_MYA: mya } });
  await a.says('Mya에 저장해 둔 키가 있어요'); await a.press('이 키 쓰기'); await a.says('쓸 기기를 골라 주세요'); await a.says('Run uname -a (1)'); assert.deepEqual([...g.seen.auth], ['Bearer one-time']); assert.deepEqual(holds(a.data, 'one-time'), []);
  const pids = () => fs.readFileSync(n, 'utf8').trim().split('\n').map(Number), last = pids().at(-1); process.kill(last); for (let i = 0; i < 60 && pids().at(-1) === last; i++) await wait(100); assert.notEqual(pids().at(-1), last); await a.press('다시 찾기'); await a.says('Run uname -a (1)');
  const now = pids().at(-1); await a.quit(); await wait(500); assert.throws(() => process.kill(now, 0), 'it ends with the app');
});

test('settings: a Claude sign-in goes straight to the secrets and never shows; the page cannot ask for anything else', MAC, async t => {
  const g = await grok(t, { machines: 1 }), dir = tmp(t), bin = path.join(dir, 'bin'), token = `sk-ant-oat01-${'Ab9_'.repeat(24)}`; fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh\necho 'Your token:'\necho '${token}'\n`, { mode: 0o755 });
  const a = await launch(t, { dir, base: g.base, env: { HOME: dir, PATH: `${bin}:/usr/bin:/bin` } }); fs.mkdirSync(path.join(dir, '.local'), { recursive: true }); fs.symlinkSync(bin, path.join(dir, '.local/bin')); await ready(t, a, 1);
  await a.press('설정'); await a.says('키체인에 보관한 키'); await a.press('Claude 로그인'); await a.says(`넣었어요(${token.length}자)`); assert.equal(g.seen.secrets.CLAUDE_CODE_OAUTH_TOKEN, token); assert.ok(!(await a.js('return document.documentElement.outerHTML')).includes('sk-ant-'));
  await a.fill('dialog input[aria-label="이미 받은 토큰 붙여넣기"]', `sk-ant-api03-${'x'.repeat(40)}`); await a.press('넣기'); await a.says('API 키예요');
  assert.equal((await a.js("return fleet.open(['https://evil.example'])")).error, '기기 주소가 아니에요.'); assert.equal((await a.js("return fleet.answers('../../etc')")).error, '그런 일을 찾을 수 없어요.'); assert.equal((await a.js("return fleet.secret('GROK','x')")).error, '넣을 수 없는 값이에요.');
  assert.equal((await a.js("return fleet.run({ kind: 'ai', ai: 'gemini', what: 'x', machines: [" + JSON.stringify(M(1)) + "] })")).error, 'Gemini는 쓴 만큼 요금이 나가요. 확인 칸을 체크하고 시작해 주세요.'); assert.equal(await a.js('return typeof require + typeof process'), 'undefinedundefined'); assert.equal(g.seen.posts, 0);
});

test('sending a job: one free machine to begin with, another by one press, and more than one means the same job on each; a different job on each machine at the same time', async t => {
  const g = await grok(t, { machines: 3, ms: 2500 }), a = await launch(t, { dir: tmp(t), base: g.base }); await ready(t, a, 3); const on = () => a.js("return [...document.querySelectorAll('dialog .chips [aria-pressed=true]')].map(b => b.firstChild.textContent)"), pick = n => a.js(`document.querySelectorAll('dialog .chips button')[${n}].click()`), sent = async n => { for (let i = 0; i < 80 && g.seen.posts < n; i++) await wait(50); assert.equal(g.seen.posts, n); };
  await a.press('일 시키기'); assert.deepEqual(await on(), ['mac 1']); await pick(1); assert.deepEqual(await on(), ['mac 2']); await a.says('mac 2에서 해요'); await a.fill('dialog textarea', '시험을 돌려 줘'); await a.press('시작'); await sent(1); await a.says('Grok · mac 2');
  await a.press('일 시키기'); assert.deepEqual(await on(), ['mac 1']); await a.fill('dialog textarea', '문서를 고쳐 줘'); await a.press('시작'); await sent(2); assert.deepEqual(g.asked().map(x => x.machine), [M(2), M(1)]); await a.says('2대가 일하고');
  await a.press('일 시키기'); assert.deepEqual(await on(), ['mac 3'], 'the free one'); await pick(0); await pick(1); await pick(2); await a.says('3대가 같은 일을 각각 해요'); await a.fill('dialog textarea', '버전을 알려 줘'); await a.press('시작'); await sent(5); assert.equal(await a.js("return document.querySelectorAll('.jobs > li').length"), 5);
  await a.press('일 시키기'); await a.press('명령 실행하기'); assert.ok(!(await a.text()).includes('{i}는 몇 번째')); await a.press('한 가지 일을 여러 대에 나누기'); await a.says('2개로 나눠서 2대가 해요'); assert.equal((await on()).length, 3); await a.press('한 가지 일을 여러 대에 나누기'); await a.says('에서 해요'); assert.equal((await on()).length, 1); assert.deepEqual(a.errors, []);
});

test('the list with long work: every card keeps its size, the preview is the sentences of the answer, and a card sends work to its own machine', async t => {
  const long = '## 결과\n\n| 단계 | 결과 |\n|---|---|\n| `npm ci` | 됨 |\n\n```\nCODE\n```\n\n모두 **됩니다**. 고칠 곳은 하나입니다.'; const g = await grok(t, { machines: 3, answer: () => long }), a = await launch(t, { dir: tmp(t), base: g.base }); await ready(t, a, 3);
  const give = n => a.js(`document.querySelectorAll('.machines .give')[${n}].click()`); await give(1); await a.says('mac 2에서 해요'); await a.press('닫기'); await a.press('일 시키기'); await a.says('mac 1에서 해요'); await a.press('닫기'); await give(2); await a.says('mac 3에서 해요'); await a.fill('dialog textarea', '아주 긴 부탁입니다. '.repeat(40)); await a.press('시작'); await a.says('모두 됩니다. 고칠 곳은 하나입니다.'); assert.equal(g.asked()[0].machine, M(3));
  const said = await a.js("return document.querySelectorAll('.machines .said')[2].textContent"); assert.equal(said, '모두 됩니다. 고칠 곳은 하나입니다.'); const sizes = await a.js("return [...document.querySelectorAll('.machines .card:not(.add)')].map(c => Math.round(c.getBoundingClientRect().height))"); assert.equal(new Set(sizes).size, 1); assert.ok(sizes[0] < 330, String(sizes));
  for (const w of [420, 1000]) { await a.cdp('Emulation.setDeviceMetricsOverride', { width: w, height: 760, deviceScaleFactor: 1, mobile: false }); await wait(200); assert.ok(await a.js("return [...document.querySelectorAll('.machines li')].every(li => { const s = [...li.querySelectorAll('.can, .give, .dots')].map(x => x.getBoundingClientRect()); return s.length < 3 || (s[0].bottom - 54 <= s[1].top && s[1].right < s[2].left); })"), `nothing overlaps at ${w}`); }
  assert.deepEqual(a.errors, []);
});
