// A new version: looked for once a day, fetched and put in only when asked.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import lib from '../src/update.cjs';
import { grok, launch, ready, tmp, wait } from './drive.mjs';
const { updates, newest, newer } = lib, FEED = 'https://x.test/releases.json', DAY = 86_400_000;
const list = (version, more = {}) => JSON.stringify({ currentRelease: version, releases: [{ version, updateTo: { version, pub_date: '2026-12-30T00:00:00Z', notes: '고친 것', name: version, url: 'https://x.test/files/a.zip', sha256: 'a'.repeat(64), size: 5, ...more } }] });
const make = (t, o = {}) => { const file = path.join(o.dir ?? tmp(t), 'update.json'), seen = { looks: 0, found: [], quits: 0 }, squirrel = Object.assign(new EventEmitter(), { setFeedURL: f => { seen.feed = f; }, checkForUpdates: () => { seen.asked = (seen.asked ?? 0) + 1; }, quitAndInstall: () => { seen.quits++; } }), box = { text: list('0.2.0'), now: 10 * DAY };
  return { box, seen, squirrel, u: updates({ version: '0.1.9', feed: FEED, file, squirrel, now: () => box.now, get: async () => { seen.looks++; if (box.text instanceof Error) throw box.text; return box.text; }, found: n => seen.found.push(n.version), ...o }) }; };

test('versions are compared as numbers; a list that is not right is refused', () => {
  for (const [a, b, r] of [['0.1.10', '0.1.9', true], ['1.0.0', '0.9.9', true], ['0.1.9', '0.1.9', false], ['0.1.8', '0.1.9', false], ['0.2', '0.1.9', false], ['v9.0.0', '0.1.9', false]]) assert.equal(newer(a, b), r, `${a} ${b}`);
  assert.deepEqual(newest(list('0.2.0'), FEED), { version: '0.2.0', notes: '고친 것' });
  for (const bad of ['', '<html>', 'null', '{}', list('0.2'), list('0.2.0', { sha256: '' }), list('0.2.0', { size: 0 }), list('0.2.0', { url: 'https://evil.test/a.zip' }), list('0.2.0', { url: 'http://x.test/a.zip' }), list('0.2.0', { version: '0.3.0' }), ' '.repeat(70_000)]) assert.throws(() => newest(bad, FEED), bad.slice(0, 60));
});
test('once a day it only looks, also over restarts; each new version is told once; a failed look is tried again', async t => {
  const dir = tmp(t), a = make(t, { dir }); await a.u.daily(); await a.u.daily(); assert.equal(a.seen.looks, 1); assert.deepEqual(a.seen.found, ['0.2.0']); assert.equal(a.seen.asked, undefined, 'nothing is fetched by itself');
  const b = make(t, { dir }); b.box.now = 10 * DAY + DAY - 1; await b.u.daily(); assert.equal(b.seen.looks, 0); b.box.now++; b.box.text = new Error('offline'); await b.u.daily(); b.box.text = list('0.2.0'); await b.u.daily(); await b.u.daily(); assert.equal(b.seen.looks, 2); assert.deepEqual(b.seen.found, [], 'told before'); assert.equal(b.u.state().next.version, '0.2.0');
  b.box.now += DAY; b.box.text = list('0.3.0'); await b.u.daily(); assert.deepEqual(b.seen.found, ['0.3.0']); b.box.now = 5 * DAY; await b.u.daily(); assert.equal(b.seen.looks, 4, 'the clock was set back');
});
test('fetching once for all who ask, then putting it in; trouble is said and can be tried again', async t => {
  const { u, box, seen, squirrel } = make(t); await assert.rejects(u.take(), /받을 버전이 없어요/); assert.throws(() => u.apply(), /먼저/); box.text = list('0.1.9'); assert.equal((await u.look()).next, null); box.text = new Error('RAW'); await assert.rejects(u.look(), /확인하지 못했어요/); box.text = list('0.2.0'); await u.look();
  const bad = u.take(); assert.equal(u.state().step, 'fetching'); squirrel.emit('error', new Error('RAW')); await assert.rejects(bad, e => /받지 못했어요/.test(e.message) && !/RAW/.test(e.message)); assert.equal(u.state().step, null);
  const one = u.take(), two = u.take(); squirrel.emit('update-downloaded'); assert.equal((await one).step, 'ready'); await two; await u.take(); assert.equal(seen.asked, 2); assert.deepEqual(seen.feed, { url: FEED, serverType: 'json' }); await u.look(); await u.daily(); assert.equal(seen.looks, 3, 'nothing more to look for'); u.apply(); assert.equal(seen.quits, 1); assert.equal(squirrel.listenerCount('error'), 0);
  const slow = make(t, { late: 50 }); await slow.u.look(); await assert.rejects(slow.u.take(), /받지 못했어요/);
});
test('one button in the settings: looks, fetches, and opens the app again', async t => {
  const dir = tmp(t), log = path.join(dir, 'log'), box = { v: '0.0.1', asked: [] }, s = http.createServer((q, r) => { box.asked.push(q.headers); box.v ? r.end(list(box.v, { url: `http://127.0.0.1:${s.address().port}/files/a.zip` })) : (r.writeHead(500), r.end()); }); await new Promise(ok => s.listen(0, '127.0.0.1', ok)); t.after(() => { s.closeAllConnections(); s.close(); });
  const g = await grok(t, { machines: 1 }), a = await launch(t, { dir, base: g.base, env: { FLEET_TEST_FEED: `http://127.0.0.1:${s.address().port}/releases.json`, FLEET_TEST_SQUIRREL: path.join(import.meta.dirname, 'squirrel.cjs'), FLEET_TEST_LOG: log } }); await ready(t, a, 1);
  assert.equal(box.asked.length, 1, 'the look of the day'); assert.ok(!box.asked[0].cookie && !box.asked[0].authorization); await a.press('설정'); await a.says('하루에 한 번'); await a.press('업데이트 확인'); await a.says('지금 최신 버전을 쓰고 있어요'); box.v = null; await a.press('업데이트 확인'); await a.says('확인하지 못했어요'); await a.says('다운로드 페이지');
  box.v = '9.0.0'; fs.writeFileSync(`${log}.bad`, ''); await a.press('업데이트 확인'); await a.says('9.0.0 받는 중'); await a.says('받지 못했어요'); assert.ok(!(await a.text()).includes('RAW')); fs.rmSync(`${log}.bad`);
  await a.press('9.0.0 받기'); await a.says('9.0.0 받는 중'); await a.js("document.querySelector('dialog[open]').close()"); await a.press('새 버전 9.0.0'); await a.says('다시 열어 적용'); await a.says('기기에서 하던 일은 계속돼요'); assert.ok(!fs.existsSync(log), 'it waits for the person');
  await a.press('다시 열어 적용'); for (let i = 0; i < 40 && !fs.existsSync(log); i++) await wait(50); assert.equal(JSON.parse(fs.readFileSync(log, 'utf8')).serverType, 'json'); assert.deepEqual(a.errors, []);
});
