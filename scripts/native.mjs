// Builds the two small programs next to the app: the Chrome sign-in helper and the MCP one. `test` makes the ones the tests use, which never touch the real Chrome, app or socket.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
const here = path.join(import.meta.dirname, '..'), NAMES = { 'chrome-login': 'chrome-login', 'grok-fleet-mcp': 'mcp' };
export const native = o => Object.keys(NAMES).map(n => one(n, o));
function one(name, { testing = false, arch = process.arch } = {}) {
  const src = path.join(here, `native/${NAMES[name]}.swift`), dir = path.join(here, 'build/native'), out = path.join(dir, testing ? `${name}-test` : name); fs.mkdirSync(dir, { recursive: true });
  if (testing && fs.existsSync(out) && fs.statSync(out).mtimeMs > fs.statSync(src).mtimeMs) return out;
  execFileSync('xcrun', ['swiftc', '-O', '-swift-version', '5', '-target', `${arch === 'x64' ? 'x86_64' : 'arm64'}-apple-macosx14.0`, ...(testing ? ['-D', 'TESTING'] : []), src, '-o', out, '-framework', 'Security', '-lsqlite3'], { stdio: ['ignore', 'inherit', 'inherit'] });
  return out;
}
// The Windows one is made here too: Go builds it for Windows on any computer.
export function windowsHelper({ testing = false } = {}) {
  const out = path.join(here, 'build/native', testing ? 'grok-fleet-mcp-test.exe' : 'grok-fleet-mcp.exe'); fs.mkdirSync(path.dirname(out), { recursive: true });
  execFileSync('go', ['build', '-trimpath', '-ldflags', `-s -w${testing ? ' -X main.testing=yes' : ''}`, '-o', out, '.'], { cwd: path.join(here, 'native/win'), env: { ...process.env, GOOS: 'windows', GOARCH: 'amd64', CGO_ENABLED: '0' }, stdio: ['ignore', 'inherit', 'inherit'] });
  return out;
}
if (process.argv[1] === import.meta.filename) { const o = { testing: process.argv[2] === 'test' }; console.log(process.platform === 'win32' ? windowsHelper(o) : native(o).join('\n')); }
