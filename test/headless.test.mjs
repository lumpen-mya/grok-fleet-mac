// Running without a window, on a Mac: an icon in the menu bar, and a Dock icon only while a window is open. Both are pretend ones here (bar.cjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import electron from 'electron';
import lib from '../src/bar.cjs';
import { GOOD, grok, launch, MAC, ready, tmp, wait, WIN } from './drive.mjs';
const { again, items, wanted } = lib, until = async (f, want, ms = 12_000) => { let got; for (const end = Date.now() + ms; Date.now() < end; await wait(60)) { got = await f(); try { assert.deepEqual(got, want); return; } catch {} } assert.deepEqual(got, want); };
const kept = a => path.join(a.data, 'headless.json'), tool = (a, name, args) => new Promise((ok, no) => { const c = net.connect(path.join(a.data, 'mcp.sock'), () => c.write(`${JSON.stringify({ tool: name, args })}\n`)); let s = ''; c.on('data', d => { s += d; }); c.on('end', () => ok(JSON.parse(s))); c.on('error', no); });
const heard = a => until(() => fs.existsSync(path.join(a.data, 'mcp.sock')), true), none = async (a, why) => { await wait(700); assert.equal(await a.pages(), 0, why); assert.equal((await a.bar()).windows, 0, why); }, shows = a => until(() => a.pages(), 1);
const begin = async (t, o = {}) => { const dir = o.dir ?? tmp(t), g = await grok(t, { machines: 2, ...o.grok }), a = await launch(t, { dir, base: g.base, env: o.env }); await ready(t, a, g.box.size); return { dir, g, a, next: (more = {}) => { fs.rmSync(path.join(a.data, 'mcp.sock'), { force: true }); return launch(t, { dir, base: g.base, env: o.env, ...more }); } }; };

test('off unless the file says on; never on Windows; the lines of the menu; what `activate` means', async t => {
  const f = path.join(tmp(t), 'headless.json'); assert.equal(wanted(f, true), false); for (const [s, r] of [['', false], ['{', false], ['null', false], ['{"on":"yes"}', false], ['{"on":false}', false], ['{"on":true}', true]]) { fs.writeFileSync(f, s); assert.equal(wanted(f, true), r, s); } assert.equal(wanted(f, false), false);
  const say = o => items({ small: true, working: 0, stopped: false, ...o }, {})[0].label; assert.deepEqual([say({}), say({ working: 2 }), say({ working: 2, stopped: true })], ['모두 쉬는 중', '2대 일하는 중', '업데이트가 필요해요']);
  const box = { now: 0, on: true, opened: 0, late: null }, r = again({ active: () => box.on, open: () => { box.opened++; }, now: () => box.now, late: f => { box.late = f; } }), came = (now, on) => { Object.assign(box, { now, on, opened: 0, late: null }); r.came(); return box.opened; };
  assert.equal(came(5000, true), 0, 'the first start'); r.quiet(); assert.equal(came(5500, true), 0, 'just after it, or after the Dock icon changed'); assert.equal(came(6100, true), 1); assert.equal(came(6200, false), 0); box.late(); assert.equal(box.opened, 0, 'not brought to the front: the MCP helper'); came(6300, false); box.on = true; box.late(); assert.equal(box.opened, 1, 'to the front a moment later');
});

test('turned on in the settings, kept over a restart without a window; opened from the menu and closed again; turned off', MAC, async t => {
  const { a: first, next } = await begin(t); let a = first; assert.deepEqual(await a.bar(), { icon: null, lines: null, kinds: [], windows: 1 }, 'off at first'); assert.ok(!fs.existsSync(kept(a)));
  const flip = () => a.js("document.querySelector('.switch').click()"), on = () => a.js("return document.querySelector('.switch').checked"); await a.press('설정'); await a.says('창을 닫으면 Dock에서도 사라지고 메뉴 막대에만 남아요. 다음에 켤 때도 창이 열리지 않아요. 창은 메뉴 막대 아이콘에서 열 수 있어요.'); assert.equal(await on(), false); await flip(); await until(async () => (await a.bar()).icon, 'barTemplate.png');
  const now = await a.bar(); assert.deepEqual([now.kinds, now.windows, await on()], [[], 1, true], 'the open window is left alone'); assert.deepEqual(now.lines, [['모두 쉬는 중', false], '-', ['창 열기', true], ['작은 창 열기', true], ['일 시키기', true], '-', ['설정…', true], ['업데이트 확인…', true], ['창 없이 실행', true, '✓'], '-', ['끝내기', true]]);
  await flip(); await until(async () => (await a.bar()).icon, null); assert.equal(JSON.parse(fs.readFileSync(kept(a), 'utf8')).on, false); await flip(); await until(async () => (await a.bar()).icon, 'barTemplate.png'); await until(() => a.js("return document.querySelector('.switch').disabled"), false); await a.bar('창 없이 실행'); await until(on, false); await flip(); await until(async () => (await a.bar()).icon, 'barTemplate.png');
  await a.bar('close'); await until(async () => (await a.bar()).kinds, ['accessory']); assert.equal((await a.bar()).icon, 'barTemplate.png', 'the icon stays'); await a.quit();
  a = await next({ window: false }); await a.bar('front'); await heard(a); await none(a, 'neither the start nor its `activate` opens one'); assert.deepEqual((await a.bar()).kinds, ['accessory']); await a.bar('behind'); await none(a, 'the MCP helper');
  await a.bar('창 열기'); await shows(a); await a.again(); await a.says('시킨 일과 답'); await until(async () => (await a.bar()).kinds, ['accessory', 'regular']); await a.bar('front'); await wait(500); assert.equal(await a.pages(), 1); await a.bar('close'); await a.bar('front'); await until(async () => (await a.bar()).kinds, ['accessory', 'regular', 'accessory']); await none(a, 'the Dock icon went');
  await wait(600); await a.bar('late'); await shows(a); await a.again(); await a.bar('close'); await until(() => a.pages(), 0); // started once more, by Finder
  const env = { ...process.env, GROK_FLEET_QA: '1', GROK_FLEET_HOME: a.root, FLEET_TEST_BAR_AT: '', FLEET_TEST_BAR: path.join(import.meta.dirname, 'bar.cjs') }; await new Promise(ok => spawn(electron, ['.', `--user-data-dir=${a.data}`, '--use-mock-keychain'], { cwd: path.join(import.meta.dirname, '..'), env, stdio: 'ignore' }).on('exit', ok)); await shows(a); await a.again(); // and by a second copy
  await a.bar('close'); await until(() => a.pages(), 0); await a.bar('설정…'); await a.again(); await a.says('그록 화면 로그인'); await a.press('닫기'); await a.bar('업데이트 확인…'); await a.bar('작은 창 열기'); await a.again(); await until(() => a.js("return document.querySelectorAll('.mrow').length"), 2); await a.bar('close'); await until(() => a.pages(), 0);
  await a.bar('일 시키기'); await a.again(); await until(() => a.js("return Boolean(document.activeElement?.closest('.ask'))"), true); await a.bar('close'); await until(() => a.pages(), 0); await a.bar('작은 창 열기'); await a.again(); await until(() => a.js("return document.querySelectorAll('.mrow').length"), 2); await a.bar('창 열기'); await a.again(); await a.says('시킨 일과 답'); assert.deepEqual(a.errors, []);
  await a.bar('close'); await until(async () => (await a.bar()).kinds.at(-1), 'accessory'); const off = await a.bar('창 없이 실행'); assert.deepEqual([off.icon, off.kinds.at(-1)], [null, 'regular'], 'the Dock icon comes back'); await none(a, 'and opens nothing'); await a.quit();
  a = await next(); await a.says('시킨 일과 답'); assert.deepEqual([(await a.bar()).icon, (await a.bar()).kinds], [null, []]); fs.writeFileSync(kept(a), '{"on":tr'); await a.quit(); a = await next(); await a.says('시킨 일과 답'); assert.equal((await a.bar()).icon, null, 'a broken file means off');
});

test('a window at the start after all: no key, or no machine; not for a line that is down. Another AI can open one', MAC, async t => {
  const dir = tmp(t), data = path.join(dir, 'app'); fs.mkdirSync(data); fs.writeFileSync(path.join(data, 'headless.json'), '{"on":true}'); const g = await grok(t, { machines: 1 }), go = more => launch(t, { dir, base: g.base, ...more }); let a = await go(); await a.says('Grok 키를 넣어 주세요'); await until(async () => (await a.bar()).kinds, ['accessory', 'regular']); assert.equal((await a.bar()).icon, 'barTemplate.png'); assert.deepEqual((await a.bar()).lines[3], ['작은 창 열기', false]);
  await a.fill('input[type=password]', GOOD); await a.press('다음'); await a.says('쓸 기기를 골라 주세요'); await a.quit(); a = await go(); await a.says('쓸 기기를 골라 주세요'); await a.says('Run uname -a (1)'); await a.js("document.querySelector('.list select').value = 'mac'"); await a.press('이 기기 쓰기'); await a.says('지금은 쉬고'); await a.quit();
  fs.rmSync(path.join(data, 'mcp.sock'), { force: true }); a = await go({ window: false, base: 'http://127.0.0.1:9' }); await heard(a); await none(a, 'the line is down, which a window does not help'); await a.quit(); fs.rmSync(path.join(data, 'mcp.sock'), { force: true });
  a = await go({ window: false }); await heard(a); await none(a); const r = await tool(a, 'fleet_show', {}); assert.ok(!r.error, r.text); await a.again(); await until(() => a.js("return document.querySelectorAll('.pane').length"), 1); await until(async () => (await a.bar()).kinds, ['accessory', 'regular']); assert.deepEqual(a.errors, []);
});

const feed = async (t, box) => { const s = http.createServer((q, r) => { const v = box.v; r.end(JSON.stringify({ ...box.more, currentRelease: v, releases: [{ version: v, updateTo: { version: v, notes: '고친 것', url: `http://127.0.0.1:${s.address().port}/a.zip`, sha256: 'a'.repeat(64), size: 5 } }] })); }); await new Promise(ok => s.listen(0, '127.0.0.1', ok)); t.after(() => { s.closeAllConnections(); s.close(); }); return `http://127.0.0.1:${s.address().port}/releases.json`; };
const settings = async (t, box, dir) => ({ FLEET_TEST_FEED: await feed(t, box), FLEET_TEST_SQUIRREL: path.join(import.meta.dirname, 'squirrel.cjs'), FLEET_TEST_LOG: path.join(dir, 'log'), FLEET_TEST_IDLE: path.join(dir, 'idle'), GROK_FLEET_MINUTE_MS: '100' });
test('the line and the dot follow the work without a window; below the lowest version only two lines work', MAC, async t => {
  const dir = tmp(t), box = { v: '0.0.1' }, { a: first, next } = await begin(t, { dir, env: await settings(t, box, dir), grok: { ms: 4000 } }); await first.js('return fleet.headless(true)'); await first.quit();
  const a = await next({ window: false }); await heard(a); await none(a); const line = async () => { const b = await a.bar(); return [b.lines[0][0], b.icon]; }; assert.deepEqual(await line(), ['모두 쉬는 중', 'barTemplate.png']); const r = await tool(a, 'fleet_run', { task: '일', each: true }); assert.ok(!r.error, r.text);
  await until(line, ['2대 일하는 중', 'barBusyTemplate.png']); await until(line, ['모두 쉬는 중', 'barTemplate.png'], 20_000); await none(a, 'work opens nothing');
  box.v = '9.0.0'; box.more = { minimum: { version: '8.0.0', why: '까닭' } }; await a.quit(); fs.writeFileSync(path.join(a.data, 'update.json'), '{}'); const b = await next({ window: false }); await until(async () => (await b.bar()).lines[0][0], '업데이트가 필요해요'); assert.deepEqual((await b.bar()).lines.filter(l => l[1] === true).map(l => l[0]), ['창 열기', '끝내기']); await none(b, 'stopped, it opens nothing by itself');
  await b.bar('창 열기'); await b.again(); await b.says('업데이트가 필요해요'); await b.says('까닭'); assert.equal((await b.js('return fleet.headless(false)')).error, '먼저 Grok Fleet 앱을 업데이트해 주세요.'); const gone = new Promise(ok => b.p.on('exit', ok)); b.bar('끝내기').catch(() => {}); await gone;
});

test('opened again by itself at rest: without a window when there was none, in either setting, and with one when there was', MAC, async t => {
  for (const [on, open] of [[false, false], [true, false], [true, true]]) {
    const dir = tmp(t), env = await settings(t, { v: '9.0.0' }, dir), { a: first, next } = await begin(t, { dir, env }); let a = first; if (on) await a.js('return fleet.headless(true)'); await until(() => a.js('return (await fleet.updateState()).value.step'), 'ready'); if (!open) { await a.bar('close'); await until(() => a.pages(), 0); }
    fs.writeFileSync(env.FLEET_TEST_IDLE, '700'); await until(() => fs.existsSync(env.FLEET_TEST_LOG), true); assert.equal(JSON.parse(fs.readFileSync(path.join(a.data, 'update.json'), 'utf8')).back.closed, !open); await a.quit();
    a = await next({ window: open, env: { ...env, FLEET_TEST_VERSION: '9.0.0' } }); await heard(a); const how = `setting ${on}, window ${open}`; if (open) await shows(a); else await none(a, how); assert.equal((await a.bar()).icon, on ? 'barTemplate.png' : null, how); assert.equal((await a.bar()).kinds.at(-1), on ? (open ? 'regular' : 'accessory') : undefined, how); await a.quit();
  }
});

test('where there is no such setting, nothing of it is shown', async t => {
  const g = await grok(t, { machines: 1 }), a = await launch(t, { dir: tmp(t), base: g.base }); await ready(t, a, 1); if (!WIN) await a.js('delete state.headless'); // what the page gets on Windows
  await a.js('settings()'); await a.says('그록 화면 로그인'); assert.doesNotMatch(await a.text(), /창 없이|메뉴 막대/); if (WIN) { assert.match((await a.js('return fleet.headless(true)')).error, /Mac에서만/); assert.ok(!fs.existsSync(kept(a))); } assert.deepEqual(a.errors, []);
});
