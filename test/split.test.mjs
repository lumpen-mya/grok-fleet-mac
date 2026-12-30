// Several machines' screens side by side, against a made-up Grok site.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { grok, launch, M, ready, tmp, wait } from './drive.mjs';
export async function site(t) {
  const web = http.createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end(`<title>m</title><body style="background:#dfe3ff;font:16px sans-serif"><p>MACHINE ${q.url.slice(-4)}</p>`); });
  await new Promise(ok => web.listen(0, ok)); t.after(() => { web.closeAllConnections(); web.close(); }); return `http://localhost:${web.address().port}/agents`;
}
test('machines side by side: each gets its own part of the window, chips add and remove them, and one box sends the work to all shown', async t => {
  const web = await site(t), g = await grok(t, { machines: 4 }), a = await launch(t, { dir: tmp(t), base: g.base, env: { FLEET_TEST_WEB: web, FLEET_TEST_SEEN: '1' } }); await ready(t, a, 4);
  const holes = () => a.js("return [...document.querySelectorAll('.pane')].map(p => { const r = p.querySelector('.hole').getBoundingClientRect(); return [p.dataset.id, Math.round(r.width), Math.round(r.height), Math.round(r.x), Math.round(r.y)]; })");
  const fits = async n => { let h, s; for (let i = 0; i < 40; i++) { await wait(100); h = await holes(); s = (await a.screens()).filter(x => h.some(([id]) => x.url.endsWith(id))); if (h.length === n && s.length === n && h.every(([id, w, y]) => s.some(x => x.url.endsWith(id) && Math.abs(x.width - w) <= 1 && Math.abs(x.height - y) <= 1))) return h; } assert.fail(JSON.stringify({ h, s })); };
  await a.press('나란히 보기'); const four = await fits(4); assert.equal(new Set(four.map(x => x[3])).size, 2); assert.equal(new Set(four.map(x => x[4])).size, 2); assert.ok(four.every(([, w, h]) => w > 300 && h > 200), JSON.stringify(four));
  const chip = n => a.js(`document.querySelectorAll('.chip')[${n}].click()`); await chip(3); const three = await fits(3); assert.ok(three[2][1] > three[0][1] * 1.9, 'the last one fills the row'); await chip(2); const two = await fits(2); assert.equal(two[0][4], two[1][4]);
  await a.fill('.ask textarea', '버전을 알려 줘'); await chip(2); await fits(3); assert.equal(await a.js("return document.querySelector('.ask textarea').value"), '버전을 알려 줘'); await chip(2); await fits(2); // what is typed stays
  await a.press('보내기'); await a.says('에 보냈어요'); for (let i = 0; i < 60 && g.seen.posts < 2; i++) await wait(50); await wait(400); assert.equal(g.seen.posts, 2); assert.deepEqual(g.asked().map(x => x.machine).sort(), [M(1), M(2)]); assert.equal(await a.js("return document.querySelector('.ask textarea').value"), '');
  await chip(1); await fits(1); await a.press('시킨 일'); await a.says('시킨 일과 답'); await a.says(/^끝남 · /m); assert.equal((await a.js("return document.querySelectorAll('.jobs > li').length")), 2); assert.deepEqual(a.errors, []);
});
test('a machine taken off the list or deleted on Grok leaves the screen by itself; one opened for a look before adding it stays', async t => {
  const web = await site(t), g = await grok(t, { machines: 5 }), a = await launch(t, { dir: tmp(t), base: g.base, env: { FLEET_TEST_WEB: web } });
  await a.says('Grok 키를 넣어 주세요'); await a.fill('input[type=password]', 'PUBLIC-TEST-KEY-0123456789'); await a.press('다음'); await a.says('Run uname -a (5)');
  await a.js("document.querySelectorAll('.list input[type=checkbox]').forEach((b, i) => { b.checked = i < 4; }); document.querySelectorAll('.list select').forEach(s => { s.value = 'mac'; })"); await a.press('이 기기 쓰기'); await a.says('4대 모두 쉬고');
  const file = path.join(a.root, 'machines.json'), saved = JSON.parse(fs.readFileSync(file)), ids = saved.map(m => m.id), five = [1, 2, 3, 4, 5].map(M).find(m => !ids.includes(m));
  const look = () => a.js(`await fleet.rename(${JSON.stringify(ids[3])}, 'mac')`); // the app looks every 20 seconds or when its window comes forward; this has it look now. What Grok said is kept for 5 seconds
  const panes = () => a.js("return [...document.querySelectorAll('.pane')].map(p => [p.dataset.id, p.querySelector('b').textContent])"), until = async (n, why) => { for (let i = 0; i < 120; i++) { if (i % 10 === 9) await look(); const p = await panes(); if (p.length === n) return p; await wait(100); } assert.fail(`${why}: ${JSON.stringify(await panes())}`); };
  const names = await a.js("return [...document.querySelectorAll('.card .name')].map(x => x.textContent)"); await a.press('나란히 보기'); await until(4, 'all shown');
  await a.fill('.ask textarea', '쓰던 말'); await a.js("document.querySelector('.ask textarea').focus()");
  fs.writeFileSync(file, JSON.stringify(saved.slice(1))); await look(); const three = await until(3, 'off the list'); // taken off the list
  assert.deepEqual(three.map(p => p[0]), ids.slice(1)); await a.says(`${names[0]} 화면을 닫았어요`); assert.equal(await a.js("return document.querySelectorAll('.chip').length"), 3);
  assert.deepEqual(three.map(p => p[1]), await a.js("return [...document.querySelectorAll('.chip')].map(x => x.textContent)"), 'the names on the screens follow the list');
  assert.deepEqual(await a.js("const e = document.querySelector('.ask textarea'); return [e.value, e === document.activeElement, e.placeholder]"), ['쓰던 말', true, '지금 보이는 3대에 똑같이 시킬 일']);
  g.box.delete(ids[1]); await look(); assert.deepEqual((await until(2, 'deleted on Grok')).map(p => p[0]), ids.slice(2));
  g.box.get(ids[2]).status = 'ARCHIVED'; await look(); assert.deepEqual((await until(1, 'archived on Grok')).map(p => p[0]), [ids[3]]);
  await a.press('보내기'); await a.says('에 보냈어요'); for (let i = 0; i < 60 && !g.seen.posts; i++) await wait(50); await wait(300); assert.deepEqual(g.asked().map(x => x.machine), [ids[3]]); // only what is still there gets the work
  g.box.delete(ids[3]); await look(); await until(0, 'the last one'); await a.says('그록 기기');
  await a.press('기기 더하기'); await a.says('Run uname -a'); await a.js("[...document.querySelectorAll('.list li')].find(l => l.innerText.includes('(' + " + JSON.stringify(five.slice(3, 4)) + " + ')')).querySelector('button').click()"); await until(1, 'a look before adding');
  fs.writeFileSync(file, JSON.stringify(saved.slice(2))); await look(); await wait(500); assert.deepEqual((await panes()).map(p => p[0]), [five]); assert.deepEqual(a.errors, []);
});
