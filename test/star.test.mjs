// A star on GitHub: asked for rarely, and not again once answered.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import lib from '../src/star.cjs';
import { grok, launch, ready, tmp, wait } from './drive.mjs';
const DAY = 86_400_000;
test('it is asked after five finished jobs and three days, once more after sixty, and never after a yes', t => {
  const file = path.join(tmp(t), 'star.json'); let at = 100 * DAY; const open = () => lib.stars({ file, now: () => at }); let s = open();
  for (let i = 0; i < 5; i++) { assert.ok(!s.due()); s.worked(); } assert.ok(!s.due(), 'too early'); at += 3 * DAY; s = open(); assert.ok(s.due()); s.shown(); assert.ok(!s.due());
  at += 59 * DAY; assert.ok(!open().due()); at += DAY; s = open(); assert.ok(s.due()); s.shown(); at += 900 * DAY; assert.ok(!open().due(), 'twice at most');
  fs.writeFileSync(file, JSON.stringify({ since: DAY, jobs: 9 })); s = open(); assert.ok(s.due()); s.over(); at += 900 * DAY; assert.ok(!open().due()); fs.writeFileSync(file, 'broken'); assert.ok(!open().due());
});
test('the app shows it over the list only, and remembers the answer', async t => {
  const g = await grok(t, { machines: 1 }), dir = tmp(t), file = path.join(dir, 'app/star.json'), read = () => JSON.parse(fs.readFileSync(file, 'utf8')); let a = await launch(t, { dir, base: g.base }); await ready(t, a, 1); assert.ok(read().since); await a.quit();
  const put = o => fs.writeFileSync(file, JSON.stringify(o)); put({ since: 1, jobs: 5 }); a = await launch(t, { dir, base: g.base });
  await a.says('잘 쓰고 계신가요?'); assert.equal(read().times, 1); await a.press('다음에 할게요'); assert.equal(await a.js("return document.getElementById('sheet').open"), false); await a.quit();
  a = await launch(t, { dir, base: g.base }); await a.says('그록 기기'); await wait(2500); assert.equal(await a.js("return document.getElementById('sheet').open"), false); await a.quit();
  put({ since: 1, jobs: 5 }); a = await launch(t, { dir, base: g.base }); await a.says('그록 기기'); await a.js('compose()'); await a.fill('dialog textarea', '쓰던 글'); await wait(2500); assert.equal(await a.js("return document.querySelector('dialog textarea')?.value"), '쓰던 글', 'never over what the person is doing'); assert.ok(!read().times);
  await a.press('닫기'); await a.js("dispatchEvent(new Event('focus'))"); await a.says('잘 쓰고 계신가요?'); await a.press('별 누르러 가기'); await wait(200); assert.equal(read().over, true); assert.deepEqual(a.errors, []);
});
