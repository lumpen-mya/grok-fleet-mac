// What an AI (Claude Desktop, Claude Code, Codex and others) starts to reach the Grok Fleet app on this computer. It speaks MCP on its own
// stdin and stdout, and hands each tool call to the app through a socket (a pipe on Windows) that only this user can open.
// The app is opened, behind everything else, only when a tool is really used. No key passes through here. The same as native/mcp.swift and
// native/win/mcp/main.go, for those who start from a list of MCP servers and may not have the app yet.
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const GET = 'https://fleet.lumpen.fyi', KNOWN = ['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25'], pause = ms => new Promise(r => setTimeout(r, ms));
const SAY = {
  none: `The Grok Fleet app is not installed on this computer. It is free and open source, for Macs with Apple Silicon and 64-bit Windows, and needs a Grok Premium plan or higher. Ask the user to get it at ${GET}, open it once and follow its first steps, then try again.`,
  other: `Grok Fleet runs on macOS and Windows only. This computer has neither. See ${GET}.`,
  shut: `The Grok Fleet app did not open. Ask the user to open it themselves, and to update it at ${GET} if it is an old version, then try again.`,
  cut: 'The Grok Fleet app closed in the middle of this. Call fleet_jobs to see how far the work got.',
};

/** Where the app listens on this computer, and how it is opened. `open` answers false when there is no app to open. */
export function thisComputer() {
  if (process.platform === 'darwin') return {
    where: () => path.join(os.homedir(), 'Library/Application Support/Grok Fleet/mcp.sock'),
    open: () => new Promise(ok => spawn('/usr/bin/open', ['-g', '-b', 'com.lumpenop.grokfleet'], { stdio: 'ignore' }).on('error', () => ok(false)).on('exit', code => ok(code === 0))),
  };
  if (process.platform === 'win32') return {
    where: () => { try { const s = fs.readFileSync(path.join(process.env.APPDATA ?? '', 'Grok Fleet', 'mcp-pipe.txt'), 'utf8'); return s.startsWith('\\\\.\\pipe\\grok-fleet-') ? s : null; } catch { return null; } },
    open: async () => {
      const app = path.join(process.env.LOCALAPPDATA ?? '', 'Programs', 'Grok Fleet', 'Grok Fleet.exe'); if (!fs.existsSync(app)) return false;
      return new Promise(ok => { const p = spawn(app, ['--behind'], { cwd: path.dirname(app), detached: true, stdio: 'ignore' }); p.on('error', () => ok(false)).on('spawn', () => { p.unref(); ok(true); }); });
    },
  };
  return null;
}

/** Answers MCP on `input` and `output`. Ends when the input ends and the answers on their way are out. */
export async function serve({ sheet, version, here = thisComputer(), input = process.stdin, output = process.stdout, patience = 40_000 }) {
  const text = (s, bad = false) => ({ content: [{ type: 'text', text: s }], isError: bad }), going = new Set(); let opening = null;
  const knock = () => new Promise(ok => { const at = here.where(); if (!at) return ok(null); const s = net.connect(at); s.once('connect', () => { s.removeAllListeners('error'); ok(s); }).once('error', () => ok(null)); });
  const wake = async () => { if (!await here.open()) return 'none'; for (const end = Date.now() + patience; Date.now() < end; await pause(300)) { const s = await knock(); if (s) { s.destroy(); return null; } } return 'shut'; };
  async function ask(tool, args) {
    if (!here) return text(SAY.other, true);
    let s = await knock(); if (!s) { const wrong = await (opening ??= wake().finally(() => { opening = null; })); if (wrong) return text(SAY[wrong], true); s = await knock(); } if (!s) return text(SAY.shut, true); // several calls at once open it once
    const back = await new Promise(ok => { let all = ''; s.setEncoding('utf8'); s.on('data', d => { all += d; }).on('error', () => ok('')).on('close', () => ok(all)); s.write(`${JSON.stringify({ tool, args })}\n`); });
    try { const o = JSON.parse(back); if (typeof o.text === 'string') return text(o.text, o.error === true); } catch { /* cut off */ } return text(SAY.cut, true);
  }
  const reply = (id, body) => output.write(`${JSON.stringify({ jsonrpc: '2.0', id, ...body })}\n`);
  for await (const line of createInterface({ input, crlfDelay: Infinity })) {
    if (!line.trim()) continue; let m; try { m = JSON.parse(line); } catch { reply(null, { error: { code: -32700, message: 'Parse error' } }); continue; }
    if (m?.id === undefined || typeof m.method !== 'string') continue; // notices need no answer
    const { id, method, params = {} } = m;
    if (method === 'initialize') reply(id, { result: { protocolVersion: KNOWN.includes(params.protocolVersion) ? params.protocolVersion : '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'grok-fleet', title: 'Grok Fleet', version }, instructions: sheet.instructions } });
    else if (method === 'ping') reply(id, { result: {} });
    else if (method === 'tools/list') reply(id, { result: { tools: sheet.tools } });
    else if (method !== 'tools/call') reply(id, { error: { code: -32601, message: 'Method not found' } });
    else if (!sheet.tools.some(t => t.name === params.name)) reply(id, { error: { code: -32602, message: 'Unknown tool' } });
    else { const one = ask(params.name, params.arguments ?? {}).then(result => reply(id, { result })).finally(() => going.delete(one)); going.add(one); }
  }
  await Promise.race([Promise.all(going), pause(2000)]);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  const read = f => JSON.parse(fs.readFileSync(new URL(f, import.meta.url), 'utf8'));
  await serve({ sheet: read('./mcp-tools.json'), version: read('../manifest.json').version }); process.exit(0);
}
