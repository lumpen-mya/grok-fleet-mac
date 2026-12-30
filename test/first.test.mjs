// The first start, for someone who has nothing yet: the key, a first machine turned on inside the app, a first job.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { grok, launch, tmp, wait, GOOD, WIN } from './drive.mjs';
test('nothing yet: each step says what to do; signing in, turning on a machine and coming back finds it; an example starts the first job', async t => {
  let out = true; const web = http.createServer((q, r) => { if (out && q.headers.host.startsWith('localhost')) { r.writeHead(302, { location: `http://127.0.0.1:${web.address().port}/login` }); return r.end(); } r.setHeader('content-type', 'text/html'); r.end('<title>m</title><p>GROK'); });
  await new Promise(ok => web.listen(0, ok)); t.after(() => { web.closeAllConnections(); web.close(); });
  const g = await grok(t, { machines: 0 }), a = await launch(t, { dir: tmp(t), base: g.base, env: { FLEET_TEST_WEB: `http://localhost:${web.address().port}/agents` } });
  await a.says('Grok Premium 이상을 구독해 주세요'); await a.says('그록에 로그인해 주세요'); await a.says('‘Grok Build key’를 만들어 주세요'); await a.js("document.querySelector('.help summary').click()"); await a.says('키가 맞지 않다고 나와요'); await a.fill('input[type=password]', GOOD); await a.press('다음');
  await a.says('첫 기기를 켜 볼까요?'); await a.says('아직 켜 둔 기기가 없어요'); await a.says('최대 8대까지'); assert.equal(await a.js("return Promise.all([...document.querySelectorAll('.os img')].map(i => i.decode().then(() => i.naturalWidth))).then(w => w.join())"), '480,480,480', 'the three desktops are shown'); assert.ok(await a.js("return document.querySelector('.guide').getBoundingClientRect().top < document.querySelector('.list').getBoundingClientRect().top"), 'what to do comes first');
  await a.press('그록 화면 열기'); await a.says('먼저 그록에 로그인해 주세요'); await a.says(WIN ? '먼저 그록에 로그인해 주세요' : '크롬 로그인 가져오기'); out = false; await a.js("document.querySelector('.pane .icon').click()"); await a.says('답이 오면 ‘다 켰어요’를 눌러 주세요'); assert.ok(!(await a.text()).includes('먼저 그록에 로그인해 주세요'));
  g.turnOn(1); await a.press('다 켰어요'); await a.says('쓸 기기를 골라 주세요'); await a.says('Run uname -a (1)'); assert.ok(await a.js("return document.querySelector('.guide').getBoundingClientRect().top > document.querySelector('.list').getBoundingClientRect().top")); await a.press('이 기기 쓰기');
  await a.says('이런 일부터 시켜 보세요'); await a.press('이 저장소가 뭐 하는 건지 설명해 줘'); await a.says('mac에서 해요'); assert.equal(g.seen.posts, 0, 'nothing is sent before 「시작」'); await a.press('시작'); await a.says('답: 이 저장소가 뭐 하는 건지 설명해 줘'); assert.equal(g.seen.posts, 1); assert.deepEqual(a.errors, []);
});
