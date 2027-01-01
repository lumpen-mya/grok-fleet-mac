// `npm run mcpb`: packs mcpb/ into dist/mcpb/grok-fleet-mcp.mcpb, for lists of MCP servers and for Claude Desktop, and writes the entry for
// the official MCP registry (mcpb/server.json), which holds this very file's sum: put up the file that was packed last. Sends nothing.
// The version is the one in mcpb/manifest.json; a published one never changes, so a change needs a new number.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
const here = path.join(import.meta.dirname, '..'), out = path.join(here, 'dist/mcpb'), from = path.join(out, 'bundle'), file = path.join(out, 'grok-fleet-mcp.mcpb'), REPO = 'https://github.com/lumpen-mya/grok-fleet-mac';
const json = f => JSON.parse(fs.readFileSync(path.join(here, f), 'utf8')), put = (f, o) => fs.writeFileSync(f, `${JSON.stringify(o, null, 2)}\n`), m = json('mcpb/manifest.json'), sheet = json('src/mcp-tools.json');
fs.rmSync(from, { recursive: true, force: true }); fs.mkdirSync(path.join(from, 'server'), { recursive: true });
put(path.join(from, 'manifest.json'), { ...m, tools: sheet.tools.map(t => ({ name: t.name, description: t.description })) });
for (const [a, b] of [['mcpb/server.mjs', 'server/server.mjs'], ['src/mcp-tools.json', 'server/mcp-tools.json'], ['mcpb/icon.png', 'icon.png'], ['LICENSE', 'LICENSE']]) fs.copyFileSync(path.join(here, a), path.join(from, b));
execFileSync('npx', ['--yes', '@anthropic-ai/mcpb@2', 'pack', from, file], { stdio: ['ignore', 'ignore', 'inherit'], shell: process.platform === 'win32' });
const fileSha256 = createHash('sha256').update(fs.readFileSync(file)).digest('hex');
put(path.join(here, 'mcpb/server.json'), {
  $schema: 'https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json', name: 'io.github.lumpen-mya/grok-fleet', title: m.display_name, description: m.description, version: m.version,
  websiteUrl: m.homepage, repository: { url: REPO, source: 'github', id: '1517632602' }, icons: [{ src: 'https://fleet.lumpen.fyi/icon.png', mimeType: 'image/png' }],
  packages: [{ registryType: 'mcpb', identifier: `${REPO}/releases/download/mcp-v${m.version}/grok-fleet-mcp.mcpb`, fileSha256, transport: { type: 'stdio' } }],
});
console.log(`${file}\n${m.version} ${fs.statSync(file).size} bytes ${fileSha256}`);
