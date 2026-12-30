import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os';
import path from 'node:path';
import { chrome, grok, launch, ready, tmp, wait, GOOD, M, MAC } from './drive.mjs';
const everyFile = d => fs.readdirSync(d, { recursive: true, withFileTypes: true }).filter(f => f.isFile()).map(f => path.join(f.parentPath, f.name));
const holds = (d, v) => everyFile(d).filter(f => { try { return fs.readFileSync(f).includes(v); } catch { return false; } });

test('the Grok sign-in comes over from Chrome: only Grok, from the profile used last, and never through the page', MAC, async t => {
  const { createRequire } = await import('node:module'), { fromChrome, putIn } = createRequire(import.meta.url)('../src/chrome.cjs'), dir = tmp(t), env = await chrome(dir), helper = path.join(import.meta.dirname, '../build/native/chrome-login-test');
  const of = (e, more = {}) => ({ root: e.FLEET_TEST_CHROME, env: { FLEET_TEST_PASSWORD: e.FLEET_TEST_PASSWORD, ...more } }), rooms = () => fs.readdirSync(os.tmpdir()).filter(n => /^grok-fleet-\w{6}$/.test(n)).length, before = rooms();
  const got = await fromChrome(helper, of(env)); assert.deepEqual(got.map(c => `${c.host} ${c.name}=${c.value} ${c.httpOnly} ${c.sameSite} ${Boolean(c.expires)}`).sort(), ['.cursor.com team=PUBLIC-TEAM false -1 true', 'accounts.spacexsi.com sso=PUBLIC-SSO true 0 false', 'cursor.com WorkosCursorSessionToken=PUBLIC-SESSION true 1 true']);
  const set = []; assert.equal(await putIn({ set: async c => { set.push(c); }, flushStore: async () => {} }, got), 3); const main = set.find(c => c.name.startsWith('Workos')); assert.equal(main.url, 'https://cursor.com/'); assert.ok(!('domain' in main)); assert.ok(main.expirationDate > Date.now() / 1000); assert.equal(set.find(c => c.name === 'team').domain, '.cursor.com'); assert.equal(set.find(c => c.name === 'sso').sameSite, 'no_restriction');
  await assert.rejects(fromChrome(helper, of(await chrome(tmp(t), { login: false }))), /로그인되어 있지 않아요/); await assert.rejects(fromChrome(helper, { root: path.join(dir, 'none') }), /크롬을 찾지 못했어요/); await assert.rejects(fromChrome(helper, of(env, { FLEET_TEST_PASSWORD: 'wrong' })), /읽지 못했어요/);
  const locked = tmp(t), e2 = await chrome(locked); fs.chmodSync(e2.FLEET_TEST_CHROME, 0); await assert.rejects(fromChrome(helper, of(e2)), /‘파일 및 폴더’/); assert.equal(rooms(), before);
  const g = await grok(t, { machines: 1 }), a = await launch(t, { dir, base: g.base, env }); await ready(t, a, 1); await a.press('설정'); await a.press('크롬 로그인 가져오기'); await a.says('가져왔어요'); assert.ok(!/PUBLIC-(SESSION|TEAM|SSO)/.test(await a.js('return document.documentElement.outerHTML'))); assert.ok(!/PUBLIC-|BANK/.test(a.log())); assert.deepEqual(holds(a.data, 'BANK-CANARY'), []);
  await a.press('이 앱에서 로그아웃'); await a.says('로그아웃했어요'); await a.quit();
  const b = await launch(t, { dir, base: g.base, env: e2 }); await b.says('지금은 쉬고'); await b.press('설정'); await b.press('크롬 로그인 가져오기'); await b.says('‘파일 및 폴더’'); await b.press('설정 열기'); assert.deepEqual(b.errors, []); fs.chmodSync(e2.FLEET_TEST_CHROME, 0o755); await b.press('크롬 로그인 가져오기'); await b.says('가져왔어요'); assert.deepEqual(a.errors, []);
});

test('Chrome data shut by macOS: the folder window opens it, another folder or a refusal says what to do', MAC, async t => {
  const dir = tmp(t), env = await chrome(dir), g = await grok(t, { machines: 1 }), at = env.FLEET_TEST_CHROME; fs.chmodSync(at, 0);
  try {
  const a = await launch(t, { dir, base: g.base, env: { ...env, FLEET_TEST_PICK: dir, FLEET_TEST_OPENS: '1' } }); await ready(t, a, 1); await a.press('설정'); await a.press('크롬 로그인 가져오기'); await a.says('가져왔어요'); assert.deepEqual(a.errors, []); await a.quit(); fs.chmodSync(at, 0);
  const b = await launch(t, { dir, base: g.base, env: { ...env, FLEET_TEST_PICK: '/private' } }); await b.says('지금은 쉬고'); await b.press('설정'); await b.press('크롬 로그인 가져오기'); await b.says('다른 폴더를 고르셨어요'); assert.deepEqual(b.errors, []);
  } finally { fs.chmodSync(at, 0o755); } // or it cannot be cleared away
});

test('after the sign-in came over: passing through the sign-in site is not a failure, staying there is, and the notice goes once signed in', MAC, async t => {
  const { createServer } = await import('node:http'); let mode = 'stay'; // localhost stands for cursor.com, 127.0.0.1 for its sign-in site
  const web = createServer((q, r) => { const port = web.address().port, page = (body, go) => { r.setHeader('content-type', 'text/html'); r.end(`<p>${body}</p>${go ? `<script>setTimeout(() => { location.href = 'http://localhost:${port}/agents?in' }, 3500)</script>` : ''}`); };
    if (q.headers.host.startsWith('127.')) return page('SIGN-IN', mode === 'pass'); if (mode === 'in' || q.url.endsWith('?in')) return page('MACHINE'); r.writeHead(302, { location: `http://127.0.0.1:${port}/sign-in` }); r.end(); });
  await new Promise(ok => web.listen(0, ok)); t.after(() => { web.closeAllConnections(); web.close(); });
  const dir = tmp(t), g = await grok(t, { machines: 1 }), a = await launch(t, { dir, base: g.base, env: { ...await chrome(dir), FLEET_TEST_WEB: `http://localhost:${web.address().port}/agents` } }); await ready(t, a, 1);
  await a.js("document.querySelector('.card').click()"); await a.says('로그인이 필요해요');
  await a.press('크롬 로그인 가져오기'); await a.says('그록에서 다시 로그인하라고 해요'); mode = 'in'; await a.js("document.querySelector('[aria-label=\"새로 고침\"]').click()"); await wait(1500); // reloads the sign-in page itself
  await a.press('시킨 일'); await a.js("document.querySelector('.card').click()"); await wait(1200); for (const end = Date.now() + 15_000; Date.now() < end && /다시 로그인|로그인이 필요/.test(await a.text()); await wait(150)); assert.ok(!/다시 로그인|로그인이 필요/.test(await a.text()));
  mode = 'pass'; await a.js("document.querySelector('[aria-label=\"새로 고침\"]').click()"); await a.says('로그인이 필요해요'); await a.press('크롬 로그인 가져오기');
  for (const end = Date.now() + 25_000; Date.now() < end; await wait(150)) { const now = await a.text(); assert.ok(!now.includes('다시 로그인하라고'), now); if (!now.includes('가져오는 중') && !now.includes('로그인이 필요')) break; }
  assert.ok(!/다시 로그인|로그인이 필요|가져오는 중/.test(await a.text())); assert.deepEqual(a.errors, []);
});

test('the notice "sign in again" goes away when the person signs in on that page', MAC, async t => {
  const { createServer } = await import('node:http'); const web = createServer((q, r) => { const port = web.address().port; r.setHeader('content-type', 'text/html'); if (q.headers.host.startsWith('127.')) return r.end(`<p>SIGN-IN</p><script>setTimeout(() => { location.href = 'http://localhost:${port}/agents?in' }, 9000)</script>`); if (q.url.endsWith('?in')) return r.end('<p>MACHINE</p>'); r.writeHead(302, { location: `http://127.0.0.1:${port}/sign-in` }); r.end(); });
  await new Promise(ok => web.listen(0, ok)); t.after(() => { web.closeAllConnections(); web.close(); });
  const dir = tmp(t), g = await grok(t, { machines: 1 }), a = await launch(t, { dir, base: g.base, env: { ...await chrome(dir), FLEET_TEST_WEB: `http://localhost:${web.address().port}/agents` } }); await ready(t, a, 1);
  await a.js("document.querySelector('.card').click()"); await a.says('로그인이 필요해요'); await a.press('크롬 로그인 가져오기'); await a.says('그록에서 다시 로그인하라고 해요');
  for (const end = Date.now() + 25_000; Date.now() < end && (await a.text()).includes('다시 로그인하라고'); await wait(150)); assert.ok(!/다시 로그인|로그인이 필요/.test(await a.text())); assert.deepEqual(a.errors, []);
});
