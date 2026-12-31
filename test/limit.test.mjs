// How many machines work at the same moment, set by the person and kept over all jobs together.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { grok, launch, M, ready, tmp, wait } from './drive.mjs';
test('machines at once: eight to begin with and never more than three Macs, the person can change it, and what waits is still done', async t => {
  const g = await grok(t, { machines: 6, ms: 900 }), a = await launch(t, { dir: tmp(t), base: g.base }); await ready(t, a, 6);
  const all = async lines => { g.seen.peak = 0; const from = g.seen.posts; await a.js('compose()'); await a.fill('dialog textarea[aria-label="시킬 일"]', '확인해 줘'); await a.press('한 가지 일을 여러 대에 나누기'); await a.says('나눌 목록을 한 줄에'); await a.fill('dialog textarea[aria-label="나눌 목록"]', lines.join('\n')); const says = await a.js("return document.querySelector('dialog .say').textContent"); await a.press('시작');
    for (let i = 0; i < 200 && g.seen.posts < from + lines.length; i++) await wait(100); await a.says(`${lines.length}대 모두 쉬고`, 20_000); return { says, peak: g.seen.peak, posts: g.seen.posts - from }; };
  const six = n => [1, 2, 3, 4, 5, 6].map(i => `${n}-${i}`);
  assert.deepEqual(await all(six('가')), { says: '6개로 나눠서 6대가 해요. 한 번에 3대씩 일하고, 나머지는 차례를 기다려요.', peak: 3, posts: 6 }); // all six are Macs
  fs.writeFileSync(path.join(a.root, 'kinds.json'), JSON.stringify({ [M(4)]: 'linux', [M(5)]: 'linux', [M(6)]: 'linux' })); await wait(5500); await a.js("dispatchEvent(new Event('focus'))");
  await a.press('설정'); await a.says('동시에 일하는 기기'); assert.equal(await a.js("return document.querySelector('dialog select[aria-label=\"동시에 일하는 기기\"]').value"), '8'); assert.equal(await a.js("return document.querySelectorAll('dialog select[aria-label=\"동시에 일하는 기기\"] option').length"), 8);
  await a.fill('dialog select[aria-label="동시에 일하는 기기"]', '2'); await a.says('한 번에 2대까지 일해요.'); assert.deepEqual(JSON.parse(fs.readFileSync(path.join(a.root, 'limit.json'))), { atOnce: 2 }); await a.press('닫기');
  const two = await all(six('나')); assert.equal(two.peak, 2); assert.match(two.says, /한 번에 2대씩/);
  await a.press('설정'); await a.fill('dialog select[aria-label="동시에 일하는 기기"]', '8'); await a.says('한 번에 8대까지 일해요.'); await a.press('닫기');
  const most = await all(six('다')); assert.deepEqual(most, { says: '6개로 나눠서 6대가 해요.', peak: 6, posts: 6 }); assert.deepEqual(a.errors, []);
});
