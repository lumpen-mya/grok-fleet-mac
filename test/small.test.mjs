// The small window: one row for each machine, always on top, in the place of the big one.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { GOOD, grok, launch, M, ready, tmp, wait, WIN } from './drive.mjs';

const site = async t => { const web = http.createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end('<p>MACHINE</p>'); }); await new Promise(ok => web.listen(0, ok)); t.after(() => { web.closeAllConnections(); web.close(); }); return `http://localhost:${web.address().port}/agents`; };
const until = async (f, want, ms = 12_000) => { let got; for (const end = Date.now() + ms; Date.now() < end; await wait(80)) { got = await f(); try { assert.deepEqual(got, want); return; } catch {} } assert.deepEqual(got, want); };
const click = (a, sel) => a.js(`document.querySelector(${JSON.stringify(sel)}).click()`), named = (a, name) => click(a, `main > :not([hidden]) [aria-label="${name}"]`);
const shrink = async a => { await click(a, '.shrink button'); await a.again(); await until(() => a.js("return Boolean(document.querySelector('.mrow'))"), true); }, grow = async a => { await named(a, '큰 창으로 보기'); await a.again(); };
const rows = a => a.js("return [...document.querySelectorAll('.mrow')].map(r => [r.querySelector('.n').textContent, r.querySelector('.s').textContent.split(' · ')[0], r.querySelector('.w').textContent])"), row = async (a, n) => (await rows(a))[n].slice(1);
const press = (a, n) => a.js(`document.querySelectorAll('.mrow')[${n}].click()`), head = a => a.js("return document.querySelector('.mhead b')?.textContent"), line = a => a.js("return document.querySelector('.mline b')?.textContent"), aim = a => a.js("return document.querySelector('.mask select').selectedOptions[0]?.textContent");
const HELPER = `--require ${JSON.stringify(path.join(import.meta.dirname, 'menu.cjs')).replaceAll('\\\\', '/')}`; // menu.cjs, inside the app
// Windows counts an unseen border into outerWidth and screenX.
const give = async (a, text) => { await a.fill('.mask textarea', text); await named(a, '보내기'); }, typed = a => a.js("return document.querySelector('.mask textarea').value"), box = a => a.js('return [screenX + (outerWidth - innerWidth) / 2, screenY, innerWidth, innerHeight]'), area = a => a.js('return [screen.availLeft, screen.availTop, screen.availWidth, screen.availHeight]');
const tool = (a, name, args) => new Promise((ok, no) => { const f = path.join(a.data, WIN ? 'mcp-pipe.txt' : 'mcp.sock'), c = net.connect(WIN ? fs.readFileSync(f, 'utf8') : f, () => c.write(`${JSON.stringify({ tool: name, args })}\n`)); let s = ''; c.on('data', d => { s += d; }); c.on('end', () => ok(JSON.parse(s))); c.on('error', no); });

test('small and big again: the web screens are closed and come back; the place, the mode and the line are kept over a restart', async t => {
  const web = await site(t), g = await grok(t, { machines: 3 }), dir = tmp(t), ask = path.join(dir, 'ask'), env = { FLEET_TEST_WEB: web, FLEET_TEST_SEEN: '1', NODE_OPTIONS: HELPER, FLEET_TEST_ASK: ask }; let a = await launch(t, { dir, base: g.base, env }); await ready(t, a, 3); await a.press('나란히 보기'); await until(async () => (await a.screens()).length, 3);
  await a.js("document.querySelector('.ask select').value = 'claude'; document.querySelector('.ask select').dispatchEvent(new Event('change'))"); await a.fill('.ask textarea', '쓰던 말'); const big = fs.existsSync(path.join(a.data, 'window.json')) && fs.readFileSync(path.join(a.data, 'window.json'), 'utf8');
  await shrink(a); await until(async () => (await a.screens()).length, 0); assert.equal(await typed(a), '쓰던 말'); assert.equal(await a.js("return document.querySelector('.mask textarea').placeholder"), 'Claude에게 시킬 일');
  const [ax, ay, aw, ah] = await area(a); await until(async () => { const [x, y, w, h] = await box(a); return [w, x + w, y + h]; }, [320, ax + aw - 20, ay + ah - 20]); assert.equal(await head(a), '모두 쉬는 중');
  // It grows away from the nearer edge, comes back to the same place, and never gets higher than the screen.
  const low = await box(a); await press(a, 0); await until(async () => { const [, y, , h] = await box(a); return [y < low[1], y + h]; }, [true, low[1] + low[3]]); await press(a, 0); await until(() => box(a), low);
  await a.js(`moveTo(${ax + 30}, ${ay + 30})`); await until(async () => (await box(a)).slice(0, 2), [ax + 30, ay + 30]); if (WIN) { fs.writeFileSync(ask, 'moved'); await until(() => fs.existsSync(`${ask}.done`), true); fs.rmSync(`${ask}.done`); } // Windows says so only at the end of a drag by hand
  await press(a, 0); await until(async () => { const [x, y, , h] = await box(a); return [x, y, h > low[3]]; }, [ax + 30, ay + 30, true]);
  await a.js('return fleet.size({ width: 320, height: 9000 })'); await until(async () => { const [, y, , h] = await box(a); return [h, y >= ay && y + h <= ay + ah]; }, [ah - 40, true]);
  for (const bad of ['{ width: 320 }', '{ width: NaN, height: 100 }', "{ width: '320', height: 100 }", '{ width: 320, height: -5 }', 'null']) assert.match((await a.js(`return fleet.size(${bad})`)).error, /창 크기/); await press(a, 0);
  await named(a, '한 줄로 접기'); assert.equal(await line(a), '모두 쉬는 중'); await until(async () => { const [x, y, w, h] = await box(a); return [x, y, w < 320, h]; }, [ax + 30, ay + 30, true, 44]); await a.quit();
  a = await launch(t, { dir, base: g.base, env }); await until(() => line(a), '모두 쉬는 중'); await until(async () => { const [x, y, w, h] = await box(a); return [x, y, w < 320, h]; }, [ax + 30, ay + 30, true, 44]); assert.equal((await a.screens()).length, 0);
  await click(a, '.mline'); await until(async () => (await box(a))[2], 320); await a.fill('.mask textarea', '작은 창에서 쓰던 말'); await grow(a); await a.press('나란히 보기'); await until(async () => (await a.screens()).length, 3); assert.equal(await a.js("return document.querySelector('.ask textarea').value"), '작은 창에서 쓰던 말'); assert.equal(await a.js("return document.querySelector('.ask textarea').placeholder"), 'mac 1에 시킬 일', 'words for one do not become words for all');
  await a.js("[...document.querySelectorAll('.chip')].at(-1).click()"); await until(() => a.js("return document.querySelectorAll('.pane').length"), 2); await shrink(a); await a.js("const s = document.querySelector('.mask select'); s.value = s.options[2].value; s.dispatchEvent(new Event('change'))"); await grow(a); await a.press('나란히 보기'); await until(() => a.js("return document.querySelector('.ask textarea').placeholder"), 'mac 3에 시킬 일');
  if (big) assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(path.join(a.data, 'window.json'), 'utf8'))).sort(), Object.keys(JSON.parse(big)).sort()); assert.ok(JSON.parse(fs.readFileSync(path.join(a.data, 'window.json'), 'utf8')).width >= 420, 'the small one never writes over it'); assert.equal(JSON.parse(fs.readFileSync(path.join(a.data, 'small.json'), 'utf8')).on, false);
  for (const f of fs.readdirSync(a.data).filter(f => f.endsWith('.json'))) assert.doesNotMatch(fs.readFileSync(path.join(a.data, f), 'utf8'), new RegExp(`${GOOD}|쓰던 말`)); assert.deepEqual(a.errors, []);
});

test('the rows say what each machine is on; a new answer waits until it is opened, folded or not', async t => {
  const g = await grok(t, { machines: 4, ms: q => (/오래/.test(q) ? 60_000 : 300), answer: q => `**${q}** 끝냈어요.\n\n- 하나\n- 둘`, exit: q => (/실패/.test(q) ? 3 : 0) }), a = await launch(t, { dir: tmp(t), base: g.base }); await ready(t, a, 4);
  await tool(a, 'fleet_run', { task: '먼저 한 일', machines: ['mac 4'] }); await a.says('먼저 한 일 끝냈어요'); await shrink(a);
  assert.deepEqual(await rows(a), [['mac 1', '쉬는 중', '아직 시킨 일이 없어요'], ['mac 2', '쉬는 중', '아직 시킨 일이 없어요'], ['mac 3', '쉬는 중', '아직 시킨 일이 없어요'], ['mac 4', '쉬는 중', '마지막으로 시킨 일 방금']], 'what came before it went small is not new');
  // The first free machine, until one is picked.
  assert.equal(await aim(a), 'mac 1'); await give(a, '오래 걸리는 일'); await until(() => row(a, 0), ['일하는 중', '오래 걸리는 일']); assert.equal(await typed(a), ''); await until(() => aim(a), 'mac 2'); assert.equal(await head(a), '1대 일하는 중');
  await a.js("const s = document.querySelector('.mask select'); s.value = s.options[2].value; s.dispatchEvent(new Event('change'))"); await a.fill('.mask textarea', '버전 정리'); const enter = more => a.js(`document.querySelector('.mask textarea').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...${JSON.stringify(more)} }))`);
  await enter({ isComposing: true }); await wait(300); assert.equal(g.seen.posts, 2, 'a syllable being put together is not sent'); await enter({}); await until(() => g.asked().at(-1), { machine: M(3), q: '버전 정리' });
  await a.fill('.mask textarea', '쓰는 중인 말'); await until(() => row(a, 2), ['답 도착', '버전 정리 끝냈어요. - 하나 - 둘']); assert.equal(await typed(a), '쓰는 중인 말'); assert.equal(await aim(a), 'mac 3');
  // Folded, and after the page was made anew, it is still new.
  await named(a, '한 줄로 접기'); assert.equal(await line(a), 'mac 3 답 도착'); assert.equal(await a.js("return document.querySelectorAll('.ts .tile').length + ' ' + document.querySelectorAll('.ts .busy').length + ' ' + document.querySelectorAll('.ts .new').length"), '4 1 1');
  await tool(a, 'fleet_run', { task: '두 번째', machines: ['mac 4'] }); await until(() => line(a), '답 2개 도착'); await a.js('setTimeout(() => location.reload(), 50)'); await wait(600); await until(() => line(a), '답 2개 도착'); await click(a, '.mline'); assert.equal(await typed(a), '쓰는 중인 말'); assert.equal(await aim(a), 'mac 3');
  // Opened: the whole answer, and it is not new any more.
  await press(a, 2); await until(() => a.js("return document.querySelectorAll('.mopen:not([hidden]) .md li').length"), 2); assert.equal(await a.js("return document.querySelectorAll('.mrow')[2].getAttribute('aria-expanded') + document.querySelectorAll('.mrow')[2].className"), 'truemrow read'); assert.deepEqual(await row(a, 2), ['방금', '버전 정리']);
  await press(a, 3); assert.equal(await a.js("return document.querySelectorAll('.mopen:not([hidden])').length"), 1, 'one at a time'); assert.equal(await aim(a), 'mac 4'); await press(a, 3); await until(() => row(a, 3), ['쉬는 중', '마지막으로 시킨 일 방금']); await until(() => row(a, 2), ['쉬는 중', '마지막으로 시킨 일 방금']); await named(a, '한 줄로 접기'); assert.equal(await line(a), '1대 일하는 중'); await click(a, '.mline');
  // A failed one, and what a working one was asked.
  await press(a, 1); await press(a, 1); await give(a, '실패하는 일'); await until(async () => (await row(a, 1))[0], '실패', 25_000); assert.equal(await a.js("return document.querySelectorAll('.mrow')[1].className"), 'mrow new bad'); await press(a, 1); assert.match(await a.js("return document.querySelector('.mopen:not([hidden]) .wrong').textContent"), /실패/);
  await press(a, 0); await until(() => a.js("return document.querySelector('.mopen:not([hidden]) .ask1').textContent"), '오래 걸리는 일'); g.tell(M(1), 'tool_call', { callId: 'c', name: 'run_terminal_cmd', status: 'running', args: { command: 'npm test' } }); await until(() => a.js("return document.querySelector('.mstep').textContent"), 'npm test 실행하는 중', 25_000);
  // What goes wrong is said above the field, and a machine that is gone gets no work.
  g.box.get(M(4)).status = 'EXPIRED'; await until(async () => (await row(a, 3))[0], '꺼짐', 20_000); assert.equal(await a.js("return document.querySelectorAll('.mask option').length"), 3);
  await give(a, 'x'.repeat(20_001)); await a.says('시킬 일이 너무 길어요'); await a.fill('.mask textarea', ''); assert.equal(await a.js("return document.querySelector('.merr').hidden"), true);
  // To the list, with that job open.
  await press(a, 2); await a.js("document.querySelector('.mopen:not([hidden]) .mbig').click()"); await a.again(); await a.says('시킨 일과 답'); await until(() => a.js("return [...document.querySelectorAll('.jobs details[open] .title')].map(x => x.textContent)"), ['버전 정리']); assert.deepEqual(a.errors, []);
});

test('no key or no machine, no small window; it goes big when the key is lost', async t => {
  const g = await grok(t, { machines: 1 }), dir = tmp(t), a = await launch(t, { dir, base: g.base }); await a.says('Grok 키를 넣어 주세요'); assert.equal(await a.js("return document.querySelectorAll('.shrink').length"), 0); assert.match((await a.js('return fleet.small({})')).error, /키를 넣어/);
  await a.fill('input[type=password]', GOOD); await a.press('다음'); await a.says('쓸 기기를 골라 주세요'); assert.match((await a.js('return fleet.small({})')).error, /기기를 먼저/); await a.says('Run uname -a (1)'); await a.js("document.querySelector('.list select').value = 'mac'"); await a.press('이 기기 쓰기'); await a.says('지금은 쉬고');
  await shrink(a); await a.js('setTimeout(() => fleet.forgetKey(), 50)'); await a.again(); await a.says('Grok 키를 넣어 주세요'); assert.equal(JSON.parse(fs.readFileSync(path.join(a.data, 'small.json'), 'utf8')).on, false); assert.deepEqual(a.errors, []);
});

test('the menu goes both ways, opens the settings in the big window, and puts the caret in the field; the small one stays on top', async t => {
  const dir = tmp(t), ask = path.join(dir, 'ask'), g = await grok(t, { machines: 2 }), a = await launch(t, { dir, base: g.base, env: { NODE_OPTIONS: HELPER, FLEET_TEST_ASK: ask } });
  const menu = async label => { fs.writeFileSync(`${ask}.tmp`, label); fs.renameSync(`${ask}.tmp`, ask); for (let i = 0; i < 100; i++) { await wait(50); try { const r = JSON.parse(fs.readFileSync(`${ask}.done`, 'utf8')); fs.rmSync(`${ask}.done`); return r; } catch {} } throw new Error('no menu'); };
  await a.says('Grok 키를 넣어 주세요'); assert.deepEqual((await menu('?')).items, [['작은 창으로 보기', false]]); await ready(t, a, 2); assert.deepEqual((await menu('작은 창으로 보기')).items, [['작은 창으로 보기', true]]); await a.again(); await until(() => a.js("return document.querySelectorAll('.mrow').length"), 2);
  await until(async () => { const { items, windows } = await menu('?'); return { items, windows }; }, { items: [['큰 창으로 보기', true]], windows: [{ top: true, resizable: false, maximizable: false, full: false }] });
  await named(a, '한 줄로 접기'); await menu('일 시키기'); await until(() => a.js("return document.activeElement === document.querySelector('.mask textarea') && !document.querySelector('.mfull').hidden"), true);
  if (!WIN) { await until(async () => (await menu('?')).lights.slice(-3), [false, true, { x: 13, y: 13 }]); assert.ok(await a.js("return document.querySelector('.mhead b').getBoundingClientRect().left") >= 80, 'the title keeps clear of the three buttons'); } // shown again, they are put back in their place
  await menu('설정…'); await a.again(); await a.says('그록 화면 로그인'); assert.equal(await a.js("return document.querySelector('dialog').open"), true); assert.deepEqual((await menu('?')).items, [['작은 창으로 보기', true]]); await a.press('닫기');
  await menu('작은 창으로 보기'); await a.again(); await until(() => a.js("return document.querySelectorAll('.mrow').length"), 2); await menu('큰 창으로 보기'); await a.again(); await a.says('시킨 일과 답'); assert.deepEqual(a.errors, []);
});

test('another AI showing machines, and a working row, lead to the screens in the big window', async t => {
  const web = await site(t), g = await grok(t, { machines: 3, ms: 60_000 }), a = await launch(t, { dir: tmp(t), base: g.base, env: { FLEET_TEST_WEB: web, FLEET_TEST_SEEN: '1' } }), panes = () => a.js("return [...document.querySelectorAll('.pane .top b')].map(b => b.textContent)"); await ready(t, a, 3); await shrink(a);
  const r = await tool(a, 'fleet_show', { machines: ['mac 1', 'mac 3'] }); assert.ok(!r.error, r.text); await a.again(); await until(panes, ['mac 1', 'mac 3']); await until(async () => (await a.screens()).filter(s => s.seen).length, 2);
  await shrink(a); await until(async () => (await a.screens()).length, 0); await a.js("const s = document.querySelector('.mask select'); s.value = s.options[1].value; s.dispatchEvent(new Event('change'))"); await give(a, '오래 걸리는 일'); await until(async () => (await row(a, 1))[0], '일하는 중'); await press(a, 1); await a.js("document.querySelector('.mopen:not([hidden]) .mbig').click()"); await a.again(); await until(panes, ['mac 2']); assert.deepEqual(a.errors, []);
});
