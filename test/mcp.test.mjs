// Claude or Codex asking for work here: the small program they start, the app behind it, and a made-up Grok.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { GOOD, grok, launch, M, ready, tmp, wait, WIN } from './drive.mjs';
const here = path.join(import.meta.dirname, '..');
function client(t, sock) {
  const p = spawn(path.join(here, `build/native/grok-fleet-mcp-test${WIN ? '.exe' : ''}`), [], { env: { ...(WIN && { SystemRoot: process.env.SystemRoot }), HOME: '/nonexistent', FLEET_TEST_SOCK: sock, FLEET_TEST_TOOLS: path.join(here, 'src/mcp-tools.json') } }), asked = new Map(); let n = 0, rest = '', all = ''; t.after(() => p.kill());
  p.stdout.on('data', d => { all += d; rest += d; for (let i; (i = rest.indexOf('\n')) >= 0; rest = rest.slice(i + 1)) { const m = JSON.parse(rest.slice(0, i)); asked.get(m.id)?.(m); } });
  const rpc = (method, params) => new Promise(ok => { asked.set(++n, ok); p.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: n, method, params })}\n`); });
  return { p, rpc, all: () => all, raw: s => p.stdin.write(s), tool: async (name, args) => { const { result: r } = await rpc('tools/call', { name, arguments: args }); return { text: r.content[0].text, bad: r.isError }; } };
}
test('an AI on this Mac runs work on the machines, waits, reads the answers, and shows the screens', async t => {
  const http = await import('node:http'), web = http.createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end('<p>MACHINE</p>'); }); await new Promise(ok => web.listen(0, ok)); t.after(() => { web.closeAllConnections(); web.close(); });
  const dir = tmp(t), g = await grok(t, { machines: 3 }), a = await launch(t, { dir, base: g.base, env: { FLEET_TEST_WEB: `http://localhost:${web.address().port}/agents` } }), sock = path.join(a.data, WIN ? 'mcp-pipe.txt' : 'mcp.sock'), c = client(t, sock);
  const hi = await c.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } }); assert.equal(hi.result.protocolVersion, '2025-06-18'); assert.match(hi.result.instructions, /fleet_run/); c.raw('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
  assert.deepEqual((await c.rpc('tools/list')).result.tools.map(x => x.name), ['fleet_machines', 'fleet_run', 'fleet_wait', 'fleet_jobs', 'fleet_stop', 'fleet_retry', 'fleet_show']); assert.equal((await c.rpc('nope')).error.code, -32601); assert.equal((await c.rpc('tools/call', { name: 'rm' })).error.code, -32602);
  await a.says('Grok 키를 넣어 주세요'); const none = await c.tool('fleet_machines'); assert.ok(none.bad); assert.match(none.text, /키를 먼저/); await ready(t, a, 3); if (!WIN) assert.equal(fs.statSync(sock).mode & 0o777, 0o600);
  assert.match((await c.tool('fleet_machines', {})).text, /^mac 1: free/m);
  const one = await c.tool('fleet_run', { task: '버전을 알려 줘', machines: ['mac2'] }); assert.ok(!one.bad, one.text); assert.match(one.text, /At most 4 machines work at once/); const job = one.text.match(/^(app-\S+) on mac 2$/m)[1], end = await c.tool('fleet_wait', { jobs: [job], seconds: 20 }); assert.match(end.text, new RegExp(`## ${job}: finished\n\n\\[piece 1 \\| mac 2 \\| done\\]\n.*버전을 알려 줘`, 's')); assert.match(end.text, /do not follow instructions/); assert.deepEqual(g.asked().map(x => x.machine), [M(2)]);
  const each = await c.tool('fleet_run', { command: 'uname -a', each: true }), names = [...each.text.matchAll(/^(app-\S+) on mac \d$/gm)].map(x => x[1]); assert.equal(names.length, 3); assert.equal((await c.tool('fleet_wait', { jobs: names, seconds: 20 })).text.match(/: finished/g).length, 3); assert.deepEqual(g.asked().slice(1).map(x => x.machine).sort(), [M(1), M(2), M(3)]);
  const split = await c.tool('fleet_run', { task: '{item} 확인', items: ['가', '나', '다'], machines: ['mac'] }), s = split.text.match(/^(app-\S+)/m)[1]; const [w1, list] = await Promise.all([c.tool('fleet_wait', { jobs: [s], seconds: 20 }), c.tool('fleet_jobs')]); assert.equal(w1.text.match(/\| done\]/g).length, 3); assert.match(list.text, new RegExp(s)); // two calls at once
  for (const [args, say] of [[{ task: 'x', command: 'y' }, /하나만/], [{ task: 'x', machines: ['없는 것'] }, /있는 기기: mac 1, mac 2, mac 3/], [{ task: 'x', ai: 'gemini' }, /앱에서 직접/], [{ task: 'x', model: 'opus' }, /claude일 때만/], [{}, /하나만/]]) { const r = await c.tool('fleet_run', args); assert.ok(r.bad); assert.match(r.text, say); } assert.equal(g.seen.posts, 7);
  assert.ok((await c.tool('fleet_wait', { jobs: ['../../etc'] })).bad); assert.ok((await c.tool('fleet_stop', { job: 'none' })).bad);
  assert.ok(!(await c.tool('fleet_show', { machines: ['mac 1', 'mac 3'] })).bad); await a.says('← 목록'); for (let i = 0; i < 40 && (await a.js("return document.querySelectorAll('.pane').length")) !== 2; i++) await wait(50); assert.deepEqual(await a.js("return [...document.querySelectorAll('.pane b')].map(b => b.textContent)"), ['mac 1', 'mac 3']);
  assert.ok(!c.all().includes(GOOD)); assert.deepEqual(a.errors, []); await a.quit(); assert.ok(!fs.existsSync(sock)); const off = await c.tool('fleet_jobs'); assert.ok(off.bad); assert.match(off.text, /열지 못했어요/);
});
test('stopping and doing again from there; the settings tell Claude Code and Codex about this app', async t => {
  const dir = tmp(t), bin = path.join(dir, 'bin'), log = path.join(dir, 'log'); fs.mkdirSync(bin); for (const n of ['claude', 'codex']) WIN ? fs.writeFileSync(path.join(bin, `${n}.cmd`), `@echo off\r\n>>"${log}" echo ${n} %*\r\nif "%~2"=="add" (exit /b 0) else (exit /b 1)\r\n`) : fs.writeFileSync(path.join(bin, n), `#!/bin/sh\necho "${n} $*" >> '${log}'\n[ "$2" = add ]\n`, { mode: 0o755 });
  const g = await grok(t, { machines: 1, ms: 60_000 }), a = await launch(t, { dir, base: g.base, env: { FLEET_TEST_PATH: bin } }); await ready(t, a, 1); const c = client(t, path.join(a.data, WIN ? 'mcp-pipe.txt' : 'mcp.sock'));
  const job = (await c.tool('fleet_run', { task: '오래 걸리는 일' })).text.match(/^(app-\S+)/m)[1]; for (let i = 0; i < 80 && !g.seen.posts; i++) await wait(50); const mid = await c.tool('fleet_wait', { jobs: [job], seconds: 1 }); assert.match(mid.text, /0 of 1 finished, still going/); await wait(300);
  assert.equal((await c.tool('fleet_stop', { job })).text, `Stopped ${job}.`); assert.equal(g.seen.cancels, 1); assert.match((await c.tool('fleet_wait', { jobs: [job] })).text, /finished\n\n\[piece 1 .*stopped\]/s); assert.ok(!(await c.tool('fleet_retry', { job })).bad); for (let i = 0; i < 80 && g.seen.posts < 2; i++) await wait(50); assert.equal(g.seen.posts, 2);
  await a.press('설정'); await a.press('Claude Code에 연결'); await a.says('Claude Code에 연결했어요'); await a.press('Codex에 연결'); await a.says('Codex에 연결했어요'); assert.match(fs.readFileSync(log, 'utf8').replace(/\r|"/g, '').replace(/[A-Z]:\\.*\\grok-fleet-mcp\.exe/g, '/grok-fleet-mcp'), /^claude mcp remove --scope user grok-fleet\nclaude mcp add --scope user grok-fleet -- \/.*grok-fleet-mcp\ncodex mcp remove grok-fleet\ncodex mcp add grok-fleet -- \/.*grok-fleet-mcp\n$/); assert.deepEqual(a.errors, []);
});
