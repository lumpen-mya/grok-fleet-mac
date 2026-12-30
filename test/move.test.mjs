// Moving machines about: names along the top, a name onto a screen, a screen onto another. The numbers in the names never change, and the bar still moves the window.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { grok, launch, ready, tmp, wait, WIN } from './drive.mjs';
import { site } from './split.test.mjs';
test('dragging names and screens puts them in one order, which is kept, and leaves the bar free to move the window', async t => {
  const web = await site(t), g = await grok(t, { machines: 4 }), dir = tmp(t), env = { FLEET_TEST_WEB: web, FLEET_TEST_SEEN: '1' }; let a = await launch(t, { dir, base: g.base, env }); await ready(t, a, 4);
  const chips = () => a.js("return [...document.querySelectorAll('.strip .chip')].map(c => c.textContent)"), panes = () => a.js("return [...document.querySelectorAll('.pane .top b')].map(c => c.textContent)"), mid = async (q, n, dx = 0, dy = 0) => a.js(`const r = document.querySelectorAll(${JSON.stringify(q)})[${n}].getBoundingClientRect(); return [r.x + r.width / 2 + ${dx}, r.y + r.height / 2 + ${dy}]`);
  const mouse = (type, [x, y], up) => a.cdp('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' && up ? 'none' : 'left', buttons: type === 'mouseReleased' || up ? 0 : 1, clickCount: 1 });
  const drag = async (from, to, { look, drop = true } = {}) => { await mouse('mousePressed', from); for (let i = 1; i <= 6; i++) await mouse('mouseMoved', from.map((v, k) => v + (to[k] - v) * i / 6)); await wait(60); const seen = look && await look(); if (drop) { await mouse('mouseReleased', to); await wait(350); } return seen; };
  const shown = async () => (await a.screens()).filter(s => s.seen).length, until = async (f, want, why) => { let got; for (let i = 0; i < 40; i++) { got = await f(); try { assert.deepEqual(got, want); return; } catch { await wait(100); } } assert.deepEqual(got, want, why); };
  const first = await a.js("return [...document.querySelectorAll('.card .name')].map(x => x.textContent)"), [A, B, C, D] = first; await a.press('나란히 보기'); await until(panes, first); await until(shown, 4);
  // Along the top: the name goes where it is let go, its screen goes with it, and letting go is not a press.
  await drag(await mid('.strip .chip', 3), await mid('.strip .chip', 0, -12)); await until(chips, [D, A, B, C]); await until(panes, [D, A, B, C]); await until(shown, 4);
  // A screen by its title onto another: the two change places. Meanwhile the screens are put aside, so what is under the pointer can be seen.
  const seen = await drag(await mid('.pane .top b', 0), await mid('.pane .hole', 3), { look: async () => [await (async () => { for (let i = 0; i < 20 && await shown(); i++) await wait(50); return shown(); })(), await a.js("return [document.querySelector('.ghost')?.textContent, document.querySelector('.pane.over b')?.textContent]")] });
  assert.deepEqual(seen, [0, [D, C]]); await until(panes, [C, A, B, D]); await until(chips, [C, A, B, D]); await until(shown, 4); assert.equal(await a.js("return document.querySelectorAll('.ghost, .over, .held, body.moving').length"), 0);
  // Esc puts everything back.
  await drag(await mid('.pane .top b', 0), await mid('.pane .hole', 1), { drop: false }); await a.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); await mouse('mouseReleased', await mid('.pane .top b', 1)); await until(panes, [C, A, B, D]); await until(shown, 4);
  // A plain press still takes a screen off, and a name dropped onto a screen opens there.
  const press = async p => { await mouse('mousePressed', p); await mouse('mouseReleased', p); }; await press(await mid('.strip .chip', 3)); await until(panes, [C, A, B]);
  await drag(await mid('.strip .chip', 3), await mid('.pane .hole', 1)); await until(panes, [C, D, A, B]); await until(chips, [C, D, A, B]); await until(shown, 4);
  // With the keyboard.
  await a.js("document.querySelectorAll('.strip .chip')[0].focus()"); await a.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39, modifiers: 1 }); await until(chips, [D, C, A, B]); await until(panes, [D, C, A, B]);
  // The bar to the right of the names moves the window.
  const free = () => a.js(`const s = document.querySelector('.strip .space'), r = s.getBoundingClientRect(), row = document.querySelector('.strip .chips'); return [document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === s, getComputedStyle(s).getPropertyValue('-webkit-app-region') || getComputedStyle(s).getPropertyValue('app-region'), r.width >= 40, Math.round(row.getBoundingClientRect().height) <= 52, innerWidth - document.querySelector('.strip').lastElementChild.getBoundingClientRect().right < ${WIN ? 160 : 24}]`); assert.deepEqual(await free(), [true, 'drag', true, true, true]);
  await a.cdp('Emulation.setDeviceMetricsOverride', { width: 480, height: 700, deviceScaleFactor: 1, mobile: false }); await wait(200); assert.deepEqual(await free(), [true, 'drag', true, true, true], 'in a narrow window too');
  assert.ok(await a.js("const row = document.querySelector('.strip .chips'); row.dispatchEvent(new WheelEvent('wheel', { deltaY: 60, bubbles: true })); return row.scrollLeft > 0"), 'a mouse wheel reaches the names further on'); await a.cdp('Emulation.clearDeviceMetricsOverride'); await wait(200);
  // The list has the same order, the file of machines is as it was, and both hold after a restart.
  const saved = fs.readFileSync(path.join(a.root, 'machines.json'), 'utf8'); await a.press('시킨 일'); await a.says('시킨 일과 답').catch(() => {}); const cards = () => a.js("return [...document.querySelectorAll('.card .name')].map(x => x.textContent)"); await until(cards, [D, C, A, B]); assert.deepEqual(a.errors, []); await a.quit();
  a = await launch(t, { dir, base: g.base, env }); await a.says('그록 기기'); await until(() => a.js("return [...document.querySelectorAll('.card .name')].map(x => x.textContent)"), [D, C, A, B], 'kept'); assert.equal(fs.readFileSync(path.join(a.root, 'machines.json'), 'utf8'), saved); assert.deepEqual(a.errors, []);
});
