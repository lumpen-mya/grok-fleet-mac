// What only the Windows app has: its own way to take a new version, commands that are .cmd files, and words that fit a PC.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import lib from '../src/win-update.cjs';
import update from '../src/update.cjs';
import finder from '../src/find.cjs';
import { grok, launch, ready, tmp, wait, WIN } from './drive.mjs';
const PC = WIN ? {} : { skip: 'only on Windows' }, { updates } = update, sha = b => createHash('sha256').update(b).digest('hex');

test('a new version: only the very file in the list is taken, and it is started only as it was checked', async t => {
  let sent = 0;
  const dir = path.join(tmp(t), 'update'), file = Buffer.from('PUBLIC-INSTALLER '.repeat(9000)), box = {}, s = http.createServer((q, r) => { if (q.url === '/a.exe') sent++; if (q.url === '/away') return r.writeHead(302, { location: '/a.exe' }).end(); r.end(q.url === '/list' ? JSON.stringify({ currentRelease: '0.2.0', releases: [{ version: '0.2.0', updateTo: { version: '0.2.0', url: `${base}/a.exe`, sha256: sha(file), size: file.length, ...box } }] }) : file); }); await new Promise(ok => s.listen(0, '127.0.0.1', ok)); t.after(() => { s.closeAllConnections(); s.close(); });
  const base = `http://127.0.0.1:${s.address().port}`, seen = { started: [], quits: 0 }, u = lib.winUpdater({ dir, fetch, quit: () => { seen.quits++; }, start: (f, a) => { seen.started.push([path.basename(f), a]); return {}; } }); u.setFeedURL({ url: `${base}/list` });
  const go = more => { for (const k of Object.keys(box)) delete box[k]; Object.assign(box, more); return new Promise(ok => { const end = r => { u.removeAllListeners(); ok(r); }; u.on('update-downloaded', () => end('ready')); u.on('error', e => end(e.message)); u.checkForUpdates(); }); };
  assert.throws(() => u.quitAndInstall());
  for (const [bad, say] of [[{ sha256: 'a'.repeat(64) }, /not the file/], [{ size: file.length - 1 }, /too long/], [{ size: file.length + 1 }, /not the file/], [{ url: 'https://evil.example/a.exe' }, /not a list/], [{ url: `${base}/away` }, /./], [{ version: '../../x' }, /not a list/]]) { assert.match(await go(bad), say); assert.throws(() => u.quitAndInstall()); }
  for (let i = 0; i < 25; i++) { fs.rmSync(path.join(dir, 'Grok-Fleet-Setup-0.2.0.exe'), { force: true }); assert.notEqual(await go({ url: `${base}/away` }), 'ready'); assert.equal(await go({}), 'ready', 'again right after a failure'); }
  const before = sent; assert.equal(await go({}), 'ready'); assert.equal(sent, before, 'the very file is not fetched twice'); fs.appendFileSync(path.join(dir, 'Grok-Fleet-Setup-0.2.0.exe'), 'x'); assert.equal(await go({}), 'ready'); assert.equal(sent, before + 1, 'a changed one is');
  u.quitAndInstall(); assert.deepEqual(seen, { started: [['Grok-Fleet-Setup-0.2.0.exe', ['/S', '/RUN']]], quits: 1 });
  u.installOnQuit(); assert.deepEqual(seen.started[1], ['Grok-Fleet-Setup-0.2.0.exe', ['/S']], 'the app stays closed'); assert.equal(seen.quits, 1, 'it is going already');
  fs.appendFileSync(path.join(dir, 'Grok-Fleet-Setup-0.2.0.exe'), 'x'); assert.throws(() => u.quitAndInstall(), /바뀌었어요/); assert.throws(() => u.installOnQuit(), /바뀌었어요/); assert.equal(seen.quits, 1); assert.equal(seen.started.length, 2);
});
test('an installer that cannot be started is said before the app is gone; on quit it is started once, and never while Windows shuts down', async t => {
  const dir = tmp(t), file = Buffer.from('NOT A PROGRAM'), s = http.createServer((q, r) => r.end(q.url === '/list' ? list : file)); await new Promise(ok => s.listen(0, '127.0.0.1', ok)); t.after(() => { s.closeAllConnections(); s.close(); });
  const base = `http://127.0.0.1:${s.address().port}`, list = JSON.stringify({ currentRelease: '0.2.0', releases: [{ version: '0.2.0', updateTo: { version: '0.2.0', url: `${base}/a.exe`, sha256: sha(file), size: file.length } }] }), seen = { started: [], quits: 0 };
  const make = (name, start) => { const squirrel = lib.winUpdater({ dir: path.join(dir, name), fetch, quit: () => { seen.quits++; }, start }); return updates({ version: '0.1.9', feed: `${base}/list`, file: path.join(dir, `${name}.json`), squirrel, get: async () => list, rest: async () => true }); };
  const go = async (name, start) => { const u = make(name, start); await u.daily(); for (let i = 0; i < 100 && u.state().step !== 'ready'; i++) await wait(10); assert.equal(u.state().step, 'ready'); return u; }, start = (f, a) => { seen.started.push(a); return {}; };
  const bad = await go('bad'); await bad.idle(); assert.equal(seen.quits, 0); assert.equal(bad.state().step, null, 'it is fetched again'); assert.match(bad.state().failed, /바꾸지 못했어요/);
  const down = await go('down', start); down.quit({ leaving: true }); assert.deepEqual(seen.started, []); const u = await go('quit', start); u.quit(); assert.deepEqual(seen.started, [['/S']]); const rest = await go('rest', start); await rest.idle(); await rest.idle(); rest.quit(); assert.deepEqual(seen.started, [['/S'], ['/S', '/RUN']], 'once, not again on the way out'); assert.equal(seen.quits, 1);
});
test('a .cmd file is found and runs with every word as it is', PC, async t => {
  const home = tmp(t), bin = path.join(home, 'a folder & more'); fs.mkdirSync(bin); fs.writeFileSync(path.join(bin, 'claude.cmd'), '@node "%~dp0say.js" %*\r\n'); fs.writeFileSync(path.join(bin, 'say.js'), 'console.log(JSON.stringify(process.argv.slice(2)))');
  assert.equal(await finder.find('claude', { env: { Path: 'C:\\nothing' }, home, first: [] }), null);
  const at = await finder.find('claude', { env: { Path: `C:\\nothing;"${bin}"` }, home, first: [] }); assert.equal(at.bin, path.join(bin, 'claude.cmd'));
  const words = ['mcp', 'add', '--', 'C:\\Users\\a b\\Grok Fleet\\grok-fleet-mcp.exe'], [f, args, more] = finder.how(at.bin, words); assert.deepEqual(JSON.parse(execFileSync(f, args, { ...more, encoding: 'utf8' })), words);
});
test('the words fit a PC, nothing speaks of Chrome or macOS, Claude signs in by pasting; closing the window ends the app and lets go of its work', PC, async t => {
  const g = await grok(t, { machines: 1, ms: 60_000 }), dir = tmp(t), bin = path.join(dir, 'bin'), token = `sk-ant-oat01-${'Ab9_'.repeat(24)}`; fs.mkdirSync(bin); fs.writeFileSync(path.join(bin, 'claude.cmd'), '@exit /b 0\r\n'); const { PATH, Path, ...rest } = process.env;
  const a = await launch(t, { dir, base: g.base, env: { PATH: `${bin};${PATH ?? Path}` } }); await a.says('이 PC에 암호화해서'); await ready(t, a, 1); await a.press('설정'); await a.says('이 PC에 암호화해서 보관한 키'); assert.doesNotMatch(await a.text(), /크롬|macOS|키체인|이 Mac/);
  await a.press('Claude 로그인'); await a.says('명령 창을 열었어요'); await a.fill('dialog input[aria-label="이미 받은 토큰 붙여넣기"]', token); await a.press('넣기'); await a.says(`넣었어요(${token.length}자)`); assert.equal(g.seen.secrets.CLAUDE_CODE_OAUTH_TOKEN, token); await a.press('닫기');
  await a.js('compose()'); await a.fill('dialog textarea', '오래 걸리는 일'); await a.press('시작'); for (let i = 0; i < 80 && !g.seen.posts; i++) await wait(50); await a.says('하는 중'); const [job] = fs.readdirSync(a.root).filter(n => n.startsWith('app-')); assert.ok(fs.existsSync(path.join(a.root, job, 'lock')));
  assert.deepEqual(a.errors, []); const gone = new Promise(ok => a.p.on('exit', ok)); await a.js('setTimeout(() => window.close(), 50)'); assert.notEqual(await Promise.race([gone.then(() => 'gone'), wait(8000)]), undefined, 'it ends'); assert.ok(!fs.existsSync(path.join(a.root, job, 'lock')));
});
