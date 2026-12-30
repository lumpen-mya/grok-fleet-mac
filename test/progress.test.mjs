import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { brief, follow, steps, wordsFor } from '../src/progress.mjs';
import { grok, launch, M, ready, tmp, wait } from './drive.mjs';

const sh = c => wordsFor('grok', 'run_terminal_cmd', { command: c });

test('a step is said in plain words', () => {
  for (const [c, said] of [['cd app && npm run build', 'npm run build 실행하는 중'], ['npm test -- --run', 'npm test 실행하는 중'], ['CI=1 npx vitest run', 'npx vitest 실행하는 중'], ['git log --oneline', 'git log 실행하는 중'], ['node scripts/seed.mjs --all', 'node seed.mjs 실행하는 중'],
    ['ls -la src', '파일을 찾아보는 중'], ['rg "TODO" .', '파일을 찾아보는 중'], ['./do-it now', '명령을 실행하는 중']]) assert.equal(sh(c), said, c);
  assert.equal(wordsFor('grok', 'read_file', { path: '/work/app/README.md' }), 'README.md 읽는 중'); assert.equal(wordsFor('grok', 'search_replace', { file_path: 'C:\\work\\pay.ts' }), 'pay.ts 고치는 중');
  assert.equal(wordsFor('grok', 'web_search', {}), '웹에서 찾아보는 중'); assert.equal(wordsFor('grok', 'grep', {}), '파일을 찾아보는 중'); assert.equal(wordsFor('grok', 'something_new', {}), null);
  assert.equal(wordsFor('claude', 'read_file', { path: 'a.md' }), null); assert.equal(wordsFor('claude', 'shell', { command: 'bash /w/.fleet/job/run.sh' }), 'Claude가 일하는 중'); assert.equal(wordsFor(null, 'shell', { command: 'bash /w/.fleet/job/run.sh' }), '명령을 실행하는 중');
});

test('nothing secret in a command, a file or a name is said', () => {
  const S = 'CANARY-4f9d2';
  for (const c of [`curl -H "Authorization: Bearer ${S}" https://x.example`, `export TOKEN=${S} && npm test`, `TOKEN=${S} node app.js`, `git clone https://me:${S}@github.com/a/b`, `npm config set //r/:_authToken ${S}`, `echo ${S} | docker login -p ${S}`, `${S}`, `./${S}`, `node -e "log('${S}')"`, `python3 ${S}`, `npx ${S}`, `npm run ${S}`,
    `cat > .env <<'EOF'\nKEY=${S}\nnpm ${S}\nEOF`, `cat <<EOF > a\n${S}\nEOF\nnpm test`, `bash -c 'npm ${S}'`]) assert.doesNotMatch(String(sh(c)) + brief(c), /CANARY|4f9d2/, c);
  const s = steps('grok'); for (const e of ['assistant', 'thinking']) s.take(e, { text: S }); s.take('tool_call', { callId: '1', name: 'read_file', status: 'running', args: { path: 'a.txt' }, result: S }); assert.doesNotMatch(JSON.stringify(s.now()), /CANARY/);
});

test('the step goes from one to the next, and says when it thinks', () => {
  let t = 1000; const s = steps('grok', () => t), call = (id, name, args, status = 'running') => s.take('tool_call', { callId: id, name, status, args });
  assert.equal(s.now(), null); s.take('status', { status: 'RUNNING' }); assert.deepEqual(s.now(), { text: '일할 준비를 하는 중', at: 1000 });
  t = 2000; call('a', 'read_file', { path: 'a.md' }); assert.deepEqual(s.now(), { text: 'a.md 읽는 중', at: 2000 });
  t = 3000; call('a', 'read_file', { path: 'a.md' }); assert.equal(s.now().at, 2000); // the same step told again did not begin again
  t = 5000; call('a', 'read_file', {}, 'completed'); assert.equal(s.now().text, 'a.md 읽는 중'); t = 9500; assert.deepEqual(s.now(), { text: '다음 할 일을 생각하는 중', at: 5000 });
  call('b', 'run_terminal_cmd', { command: 'npm test' }); t = 99_000; assert.deepEqual(s.now(), { text: 'npm test 실행하는 중', at: 9500 });
  s.take('status', {}); assert.equal(s.over, false); s.take('status', { status: 'FINISHED' }); assert.equal(s.now().text, '답을 가져오는 중'); assert.equal(s.over, true); call('c', 'read_file', { path: 'z' }); assert.equal(s.now().text, '답을 가져오는 중');
});

test('a feed that breaks is picked up where it was, and closed when nobody looks', async t => {
  const root = tmp(t), asked = [], open = new Set(); let then = [];
  fs.mkdirSync(path.join(root, 'j')); const put = shards => fs.writeFileSync(path.join(root, 'j', 'state.json'), JSON.stringify({ shards })); put([{ status: 'running', runId: 'run-1', agentId: M(1) }]);
  const say = (res, n, event, data) => res.write(`id: ${Date.now()}-${n}\r\nevent: ${event}\r\ndata: ${JSON.stringify(data)}\r\n\r\n`), call = (id, name, args, status = 'running') => ({ callId: id, name, status, args });
  const server = http.createServer((q, res) => { asked.push([q.url, q.headers['last-event-id'] ?? null, q.headers.authorization]); const f = then.shift() ?? (() => res.writeHead(503).end()); open.add(res); res.on('close', () => open.delete(res)); f(res); }); await new Promise(r => server.listen(0, '127.0.0.1', r)); t.after(() => { server.closeAllConnections(); server.close(); });
  let skip = 0; const live = follow({ base: `http://127.0.0.1:${server.address().port}/`, key: 'PUBLIC', root, clock: () => Date.now() + skip, quiet: 400 }); t.after(() => live.stop());
  const look = () => live.look([{ machine: M(1), job: 'j', piece: 1, ai: 'grok' }]).get(M(1))?.text, sees = async text => { for (let i = 0; i < 60; i++) { if (look() === text) return; await wait(25); } assert.equal(look(), text); };
  then = [res => { res.writeHead(200); say(res, 0, 'status', { status: 'RUNNING' }); say(res, 1, 'tool_call', call('a', 'read_file', { path: 'a.md' })); setTimeout(() => res.destroy(), 60); }, res => { res.writeHead(200); say(res, 2, 'tool_call', call('a', 'read_file', {}, 'completed')); say(res, 3, 'tool_call', call('b', 'shell', { command: 'npm test' })); }];
  assert.equal(look(), undefined); await sees('a.md 읽는 중'); assert.equal(asked[0][0], `/v1/agents/${M(1)}/runs/run-1/stream`); assert.equal(asked[0][2], 'Bearer PUBLIC');
  await wait(120); look(); assert.equal(asked.length, 1, 'it does not hammer a feed that just broke'); skip += 5000; await sees('npm test 실행하는 중'); assert.match(asked[1][1], /^\d{13}-1$/); assert.equal(asked.length, 2);
  await wait(900); assert.equal(open.size, 0, 'nobody looked: the feed is closed'); // the last step stays until there is a newer one
  then = [res => res.writeHead(410).end(), res => { res.writeHead(200); say(res, 0, 'tool_call', call('c', 'shell', { command: 'git push' })); }]; skip += 5000; await sees('git push 실행하는 중'); assert.equal(asked.at(-1)[1], null, 'an expired place starts over');
  put([{ status: 'done', runId: 'run-1', agentId: M(1) }]); assert.equal(look(), undefined); await wait(60); assert.equal(open.size, 0);
  put([{ status: 'running', runId: 'run-2', agentId: M(1) }]); then = [res => res.writeHead(404).end()]; look(); await wait(80); const n = asked.length; skip += 3_600_000; look(); await wait(60); assert.equal(asked.length, n, 'a run Grok does not know is asked for once');
  put([{ status: 'running', runId: '../../me', agentId: M(1) }]); look(); await wait(40); assert.equal(asked.length, n);
});

test('the app shows what each machine is on', async t => {
  const dir = tmp(t), g = await grok(t, { machines: 2, ms: 9000 }), app = await launch(t, { dir, base: g.base }); await ready(t, app);
  await app.js(`await fleet.run({ kind: 'ai', ai: 'grok', what: 'README대로 설치해 줘' + ', 그리고 하나씩 자세히 설명해 줘'.repeat(12), machines: ['${M(1)}'] })`); await app.says('맡은 일'); for (let i = 0; i < 60 && !g.seen.posts; i++) await wait(50);
  g.tell(M(1), 'status', { status: 'RUNNING' }); await app.says('일할 준비를 하는 중'); g.tell(M(1), 'assistant', { text: 'CANARY-WORDS' }); g.tell(M(1), 'tool_call', { callId: 'a', name: 'read_file', status: 'running', args: { path: '/w/README.md' } }); await app.says('README.md 읽는 중');
  const at = await app.js("const q = s => document.querySelector(s)?.innerText; return [q('.jobs .how'), q('.machines .step'), document.querySelectorAll('.machines .step').length, document.querySelector('.machines .card').getAttribute('aria-label')]"); assert.deepEqual(at.slice(0, 3), ['README.md 읽는 중', 'README.md 읽는 중', 1]); assert.match(at[3], /README\.md 읽는 중\. 화면 열기/);
  const tall = await app.js("return [...document.querySelectorAll('.machines .screen')].map(s => s.offsetHeight)"); assert.equal(tall[0], tall[1]);
  assert.ok(await app.js("const s = document.querySelector('.machines .screen').getBoundingClientRect(), r = document.querySelector('.machines .step').getBoundingClientRect(), t = document.querySelector('.machines .said').getBoundingClientRect(); return r.height > 10 && r.top >= t.bottom && r.bottom <= s.bottom"), 'a long job does not push the step out of the card');
  await app.press('README대로 설치해 줘'); await app.says('멈추기'); assert.equal(await app.js("return document.querySelector('.pieces .run').innerText"), 'README.md 읽는 중');
  g.tell(M(1), 'tool_call', { callId: 'b', name: 'run_terminal_cmd', status: 'running', args: { command: 'TOKEN=CANARY-VALUE npm ci' } }); await app.says('npm ci 실행하는 중');
  await app.js("document.querySelector('.machines .card').click()"); for (let i = 0; i < 60 && !(await app.js("return document.querySelector('.pane .how')?.innerText || document.querySelector('.pane .how')?.textContent"))?.includes('npm ci'); i++) await wait(60);
  assert.match(await app.js("return document.querySelector('.pane .how').textContent"), /npm ci 실행하는 중|열지 못했어요/); assert.doesNotMatch(await app.js('return document.documentElement.outerHTML + JSON.stringify(state)'), /CANARY/);
  await app.js('await back()'); await app.says(/답: README대로/, 20_000); assert.doesNotMatch(await app.text(), /하는 중/); assert.deepEqual(app.errors, []); assert.equal(g.seen.streams, 1);
});
