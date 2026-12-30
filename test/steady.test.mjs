// Grok out for a while, an app closed too soon, answers that are long or written with marks, and a button that has to be seen.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { grok, launch, ready, tmp, wait, M } from './drive.mjs';

const state = (app, n) => { try { return JSON.parse(fs.readFileSync(path.join(app.root, n, 'state.json'))); } catch { return null; } };
const until = async (f, ms = 20_000) => { for (const end = Date.now() + ms; Date.now() < end; await wait(60)) if (await f()) return; assert.fail('시간 초과'); };

test('Grok out for longer than a try lasts: the app says so and goes on by itself; a job closed before it began begins the next time', async t => {
  const dir = tmp(t), g = await grok(t, { ms: 1200 }), env = { GROK_FLEET_MINUTE_MS: '4000' }; let app = await launch(t, { dir, base: g.base, env }); await ready(t, app);
  await app.js('compose()'); await app.fill('dialog[open] textarea', '끊겨도 끝까지'); await app.press('시작'); await until(() => g.seen.posts === 1); g.seen.down = 503;
  await app.says('그록에 다시 연결되면 알아서 이어받아요', 30_000); await wait(6500); g.seen.down = 0; // the first look again fails as well
  await app.says('답: 끊겨도 끝까지', 30_000); assert.equal(g.seen.posts, 1, '두 번 시키지 않음'); assert.deepEqual(app.errors.filter(e => !/50\d/.test(e)), []); await app.quit();
  const put = (n, ago) => { const d = path.join(app.root, n), f = path.join(d, 'job.json'); fs.mkdirSync(d); fs.writeFileSync(f, JSON.stringify({ name: n, machines: [M(1)], shards: 1, prompt: `질문 ${n}`, ai: 'grok' })); fs.utimesSync(f, new Date(Date.now() - ago), new Date(Date.now() - ago)); };
  put('app-just-now', 60_000); put('app-last-week', 7 * 86_400_000); app = await launch(t, { dir, base: g.base, env }); await app.says('답: 질문 app-just-now', 20_000);
  assert.equal(state(app, 'app-last-week'), null); assert.equal(g.seen.posts, 2);
});

const LONG = '가'.repeat(30_000), MARKS = ['## 찾은 버그 2개', '', '1. **`src/login.ts:42`** 빈 값이 통과합니다.', '   - 안쪽 항목', '2. 두 번째', '', '| 파일 | 심각도 |', '|---|---|', '| a.ts | 높음 |', '', '```ts', 'if (a < b) { return "**그대로**"; }', '```', '', '[문서](https://example.com/a) <img src=x onerror="window.hit=1"> *.ts 와 *.js, snake_case_name', '마지막 줄'].join('\n');
test('an answer reads the way it was written, nothing in it runs, and a long one is whole', async t => {
  const dir = tmp(t), g = await grok(t, { answer: q => (q.includes('길게') ? LONG : MARKS) }), app = await launch(t, { dir, base: g.base }); await ready(t, app);
  await app.js('compose()'); await app.fill('dialog[open] textarea', '꾸며서'); await app.press('시작'); await app.says('찾은 버그 2개'); await until(() => app.js("return Boolean(document.querySelector('.md table'))"));
  const seen = await app.js(`const m = document.querySelector('.answer.md'), q = s => [...m.querySelectorAll(s)].map(n => n.textContent); return { h: q('h4'), li: m.querySelectorAll('ol > li').length, inner: q('ol ul li'), code: q('li code'), th: q('th'), td: q('td'), pre: q('pre'), last: q('p').at(-1), img: document.images.length, hit: window.hit ?? 0, a: m.querySelectorAll('a').length };`);
  assert.deepEqual(seen, { h: ['찾은 버그 2개'], li: 2, inner: ['안쪽 항목'], code: ['src/login.ts:42'], th: ['파일', '심각도'], td: ['a.ts', '높음'], pre: ['if (a < b) { return "**그대로**"; }'], last: '문서 (https://example.com/a) <img src=x onerror="window.hit=1"> *.ts 와 *.js, snake_case_name\n마지막 줄', img: 0, hit: 0, a: 0 });
  await until(() => app.js("return document.querySelector('.card .said').textContent.startsWith('1. src/login.ts:42 빈 값이')"));
  await app.js('compose()'); await app.fill('dialog[open] textarea', '길게'); await app.press('시작'); await until(() => app.js("return [...document.querySelectorAll('.answer.md')].some(n => n.textContent.length === 30000)")); assert.ok(!(await app.text()).includes('앞부분만')); assert.deepEqual(app.errors, []);
});

test('「시작」 is in sight without scrolling, with many machines and in a small window', async t => {
  const g = await grok(t, { machines: 7 }), app = await launch(t, { dir: tmp(t), base: g.base }); await ready(t, app, 7); await app.js('compose()');
  for (const [width, height] of [[1000, 760], [420, 480]]) {
    await app.cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }); await wait(200);
    const at = await app.js(`const d = document.querySelector('dialog[open]'), b = [...d.querySelectorAll('button')].find(b => b.textContent === '시작'), r = b.getBoundingClientRect(); return { inside: r.top > 0 && r.bottom <= Math.min(innerHeight, d.getBoundingClientRect().bottom), onTop: document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === b, scrolled: d.scrollTop };`);
    assert.deepEqual(at, { inside: true, onTop: true, scrolled: 0 }, `${width}x${height}`);
  }
});
