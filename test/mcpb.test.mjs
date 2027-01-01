// The connector people get from a list of MCP servers: with the app open, closed, missing, or closing in the middle.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { PassThrough } from 'node:stream';
import { serve } from '../mcpb/server.mjs';
const top = path.join(import.meta.dirname, '..'), sheet = JSON.parse(fs.readFileSync(path.join(top, 'src/mcp-tools.json'), 'utf8')), WIN = process.platform === 'win32';

function talk(write, read) {
  const asked = new Map(); let n = 0, rest = ''; const lost = [];
  read.setEncoding('utf8').on('data', d => { rest += d; for (let i; (i = rest.indexOf('\n')) >= 0; rest = rest.slice(i + 1)) { const m = JSON.parse(rest.slice(0, i)); (asked.get(m.id) ?? (x => lost.push(x)))(m); } });
  const rpc = (method, params) => new Promise(ok => { asked.set(++n, ok); write.write(`${JSON.stringify({ jsonrpc: '2.0', id: n, method, params })}\n`); });
  return { rpc, lost, tool: async (name, args) => { const { result: r } = await rpc('tools/call', { name, arguments: args }); return { text: r.content[0].text, bad: r.isError }; } };
}
function setup(t, { installed = true, opensIn = 0, answer = r => ({ text: `${r.tool} ${JSON.stringify(r.args)}` }) } = {}) {
  const at = WIN ? `\\\\.\\pipe\\grok-fleet-test-${randomBytes(8).toString('hex')}` : path.join(os.tmpdir(), `gf-${randomBytes(6).toString('hex')}.sock`), seen = { opened: 0 }; let app = null;
  const start = () => new Promise(ok => { app = net.createServer({ allowHalfOpen: true }, c => { let s = ''; c.setEncoding('utf8').on('error', () => {}).on('data', d => { s += d; if (s.endsWith('\n')) { const r = answer(JSON.parse(s)); if (r) c.end(`${JSON.stringify(r)}\n`); else c.destroy(); } }); }).listen(at, ok); });
  const input = new PassThrough(), output = new PassThrough(), done = serve({ sheet, version: '9.9.9', input, output, patience: 1500, here: { where: () => at, open: async () => { seen.opened++; if (!installed) return false; if (opensIn != null) setTimeout(start, opensIn); return true; } } });
  t.after(async () => { input.end(); await done; app?.close(); }); return { ...talk(input, output), input, seen, start };
}

test('it says hello, lists the tools without the app, and turns away what it does not know', async t => {
  const c = setup(t), hi = (await c.rpc('initialize', { protocolVersion: '2025-11-25' })).result; assert.equal(hi.protocolVersion, '2025-11-25'); assert.equal(hi.serverInfo.version, '9.9.9'); assert.equal(hi.instructions, sheet.instructions);
  assert.equal((await c.rpc('initialize', { protocolVersion: '1999-01-01' })).result.protocolVersion, '2025-06-18'); assert.deepEqual((await c.rpc('tools/list')).result.tools, sheet.tools); assert.deepEqual((await c.rpc('ping')).result, {});
  assert.equal((await c.rpc('tools/call', { name: 'rm' })).error.code, -32602); assert.equal((await c.rpc('resources/list')).error.code, -32601);
  c.input.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n\nnot json\n'); await c.rpc('ping'); assert.deepEqual(c.lost.map(x => x.error?.code), [-32700]); assert.equal(c.seen.opened, 0);
});
test('a tool reaches the open app; Korean, long answers and errors come back whole', async t => {
  const long = '가나다 '.repeat(60_000), c = setup(t, { answer: r => (r.tool === 'fleet_wait' ? { text: long } : r.tool === 'fleet_stop' ? { text: '없는 일이에요.', error: true } : { text: `${r.tool} ${JSON.stringify(r.args)}` }) }); await c.start();
  assert.deepEqual(await c.tool('fleet_run', { machines: '맥 1', command: 'uname -a' }), { text: 'fleet_run {"machines":"맥 1","command":"uname -a"}', bad: false });
  assert.equal((await c.tool('fleet_wait', { jobs: ['a'] })).text, long); assert.deepEqual(await c.tool('fleet_stop', { job: 'x' }), { text: '없는 일이에요.', bad: true }); assert.equal(c.seen.opened, 0);
});
test('a closed app is opened once for several calls at the same time', async t => {
  const c = setup(t, { opensIn: 400 }), all = await Promise.all(['fleet_jobs', 'fleet_machines', 'fleet_jobs'].map(n => c.tool(n, {}))); assert.deepEqual(all.map(r => r.bad), [false, false, false]); assert.equal(c.seen.opened, 1);
});
test('no app, an app that does not listen, and one that closes midway each say what to do', async t => {
  const none = await setup(t, { installed: false }).tool('fleet_jobs', {}); assert.ok(none.bad); assert.match(none.text, /not installed[\s\S]*https:\/\/fleet\.lumpen\.fyi/);
  const shut = await setup(t, { opensIn: null }).tool('fleet_jobs', {}); assert.ok(shut.bad); assert.match(shut.text, /did not open/);
  const c = setup(t, { answer: () => null }); await c.start(); const cut = await c.tool('fleet_jobs', {}); assert.ok(cut.bad); assert.match(cut.text, /fleet_jobs/);
});
test('the packed folder starts as the lists start it, and its texts fit their limits', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-mcpb-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); fs.mkdirSync(path.join(dir, 'server'));
  for (const [a, b] of [['mcpb/manifest.json', 'manifest.json'], ['mcpb/server.mjs', 'server/server.mjs'], ['src/mcp-tools.json', 'server/mcp-tools.json']]) fs.copyFileSync(path.join(top, a), path.join(dir, b));
  const m = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')), p = spawn(process.execPath, m.server.mcp_config.args.map(a => a.replace('${__dirname}', dir)), { stdio: ['pipe', 'pipe', 'inherit'] }), c = talk(p.stdin, p.stdout);
  assert.equal((await c.rpc('initialize', {})).result.serverInfo.version, m.version); assert.equal((await c.rpc('tools/list')).result.tools.length, sheet.tools.length); assert.ok(m.description.length <= 100);
  p.stdin.end(); assert.equal(await new Promise(ok => p.on('exit', ok)), 0);
});
