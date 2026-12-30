// Adding machines by what they run, and deleting them on Grok for good.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { GOOD, grok, launch, M, ready, tmp, wait } from './drive.mjs';
const rows = a => a.js("return [...document.querySelectorAll('.list li')].map(l => [l.querySelector('label span').firstChild.textContent, l.querySelector('select').value])"), pick = (a, name, kind) => a.js(`const l = [...document.querySelectorAll('.list li')].find(l => l.innerText.includes(${JSON.stringify(name)})); l.querySelector('input').checked = true; ${kind ? `l.querySelector('select').value = ${JSON.stringify(kind)};` : ''}`);
const saved = a => JSON.parse(fs.readFileSync(path.join(a.root, 'machines.json'))).map(m => [m.id, m.label]);
test('what a machine runs is picked from three, guessed from its name when that says so, and never guessed silently', async t => {
  const g = await grok(t, { machines: 4 }); g.box.get(M(2)).name = 'Macos environment setup script'; g.box.get(M(3)).name = 'Microsoft foundry local evaluation'; g.box.get(M(4)).name = 'Ubuntu build';
  const a = await launch(t, { dir: tmp(t), base: g.base }); await a.says('Grok 키를 넣어 주세요'); await a.fill('input[type=password]', GOOD); await a.press('다음'); await a.says('Ubuntu build');
  assert.deepEqual(await rows(a), [['Run uname -a (1)', ''], ['Macos environment setup script', 'mac'], ['Microsoft foundry local evaluation', 'windows'], ['Ubuntu build', 'linux']]);
  assert.deepEqual(await a.js("return [...document.querySelector('.list select').options].filter(o => !o.hidden).map(o => o.text)"), ['macOS', 'Linux', 'Windows']);
  await pick(a, '(1)'); await pick(a, 'Microsoft'); await a.press('이 기기 쓰기'); await a.says('macOS인지 Linux인지 Windows인지'); assert.equal(await a.js("return document.activeElement === document.querySelector('.list select')"), true);
  await pick(a, '(1)', 'linux'); await a.press('이 기기 쓰기'); await a.says('2대 모두 쉬고'); assert.deepEqual(saved(a), [[M(1), 'linux'], [M(3), 'windows']]); assert.deepEqual(a.errors, []);
});
test('deleting: several from the list, one from its card; not while it works for this app, and what Grok refuses is said', async t => {
  const g = await grok(t, { machines: 5, ms: 2500 }), a = await launch(t, { dir: tmp(t), base: g.base }); await a.says('Grok 키를 넣어 주세요'); await a.fill('input[type=password]', GOOD); await a.press('다음'); await a.says('(5)');
  await a.press('그록에서 지우기'); await a.says('지울 기기를 하나 이상'); assert.deepEqual(g.seen.erased, []);
  await pick(a, '(1)', 'mac'); await pick(a, '(2)', 'mac'); await a.press('이 기기 쓰기'); await a.says('2대 모두 쉬고'); await a.press('기기 더하기'); await a.says('(5)');
  g.seen.keep = M(5); await pick(a, '(3)'); await pick(a, '(5)'); await a.press('그록에서 지우기'); await a.says('1대는 지우지 못했어요'); assert.deepEqual(g.seen.erased, [M(3)]); assert.deepEqual((await rows(a)).map(r => r[0]), ['Run uname -a (4)', 'Run uname -a (5)']); assert.deepEqual(saved(a), [[M(1), 'mac'], [M(2), 'mac']]);
  await a.press('취소'); await a.says('시킨 일과 답'); const open = n => a.js(`document.querySelectorAll('.dots')[${n}].click()`);
  await a.js(`await fleet.run({ kind: 'command', what: 'sleep', machines: ['${M(1)}'] })`); await open(0); await a.press('그록에서 지우기'); await a.says('아직 끝나지 않았어요'); assert.deepEqual(g.seen.erased, [M(3)]);
  await a.press('닫기'); for (let i = 0; i < 100 && g.box.get(M(1)).status !== 'IDLE'; i++) await wait(100); await a.says(/^끝남 · /m); await open(0); await a.press('그록에서 지우기'); for (let i = 0; i < 40 && g.seen.erased.length < 2; i++) await wait(50); assert.deepEqual(g.seen.erased, [M(3), M(1)]);
  for (let i = 0; i < 40 && await a.js("return document.querySelectorAll('.card .name').length") !== 1; i++) await wait(50); assert.deepEqual(saved(a), [[M(2), 'mac']]); assert.equal(await a.js("return document.querySelectorAll('.jobs > li').length"), 1, 'its answers stay'); assert.deepEqual(a.errors, []);
});
test('saying no deletes nothing', async t => {
  const g = await grok(t), a = await launch(t, { dir: tmp(t), base: g.base, env: { FLEET_TEST_SURE: 'no' } }); await ready(t, a); await a.js("document.querySelectorAll('.dots')[0].click()"); await a.press('그록에서 지우기'); await wait(400);
  assert.deepEqual(g.seen.erased, []); assert.equal(saved(a).length, 2); assert.equal(await a.js("return document.getElementById('sheet').open"), true); assert.deepEqual(a.errors, []);
});
