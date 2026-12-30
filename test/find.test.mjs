// Finding claude and codex the way a terminal would, and knowing when the app sits somewhere it will not stay.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import finder from '../src/find.cjs';
import { grok, launch, ready, tmp, MAC } from './drive.mjs';
const { find, passingPlace } = finder, base = { PATH: '/usr/bin:/bin' }, put = (f, s) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s, { mode: 0o755 }); return f; };

test('a tool put there by nvm, fnm or a line in the shell settings is found, and node next to it runs it', MAC, async t => {
  const home = tmp(t), quiet = { home, shell: '/usr/bin/false', first: [], env: base }; assert.equal(await find('claude', quiet), null);
  for (const v of ['v9.1.0', 'v22.4.0', 'v18.0.0']) { put(path.join(home, '.nvm/versions/node', v, 'bin/claude'), '#!/usr/bin/env node\n'); put(path.join(home, '.nvm/versions/node', v, 'bin/node'), `#!/bin/sh\necho ran by ${v}\n`); }
  const nvm = await find('claude', quiet); assert.equal(nvm.bin, path.join(home, '.nvm/versions/node/v22.4.0/bin/claude')); assert.equal(execFileSync(nvm.bin, { env: { PATH: nvm.PATH } }).toString(), 'ran by v22.4.0\n');
  const fnm = put(path.join(home, 'Library/Application Support/fnm/node-versions/v24.0.0/installation/bin/codex'), '#!/bin/sh\n'); assert.equal((await find('codex', quiet)).bin, fnm);
  for (const [shell, rc] of [['/bin/zsh', '.zshrc'], ['/bin/bash', '.bash_profile']]) { // what the terminal says goes before a guess
    const mine = put(path.join(home, `from ${rc}`, 'claude'), '#!/bin/sh\n'); fs.writeFileSync(path.join(home, rc), `echo welcome\nexport PATH="$HOME/from ${rc}:$PATH"\n`);
    assert.equal((await find('claude', { ...quiet, shell, env: { ...base, HOME: home, ZDOTDIR: home } })).bin, mine);
  }
  const plain = put(path.join(home, 'first/claude'), '#!/bin/sh\n'); assert.equal((await find('claude', { ...quiet, shell: '/nonexistent', first: [path.dirname(plain)] })).bin, plain); // no shell is started for it
  fs.mkdirSync(path.join(home, 'dir/claude'), { recursive: true }); assert.notEqual((await find('claude', { ...quiet, first: [path.join(home, 'dir')] })).bin, path.join(home, 'dir/claude'));
});
test('a shell that never comes back is given up on', MAC, async t => {
  const home = tmp(t), slow = put(path.join(home, 'slow'), '#!/bin/sh\nsleep 60\n'), at = put(path.join(home, '.volta/bin/claude'), '#!/bin/sh\n'), began = Date.now();
  assert.equal((await find('claude', { home, shell: slow, first: [], env: base })).bin, at); assert.ok(Date.now() - began < 9000);
});
test('the connect button works with a Claude Code that only the terminal knows', MAC, async t => {
  const dir = tmp(t), log = path.join(dir, 'log'), bin = path.join(dir, '.nvm/versions/node/v22.4.0/bin'); put(path.join(bin, 'claude'), '#!/usr/bin/env node\n'); put(path.join(bin, 'node'), `#!/bin/sh\nshift\necho "$*" >> '${log}'\n`);
  const g = await grok(t, { machines: 1 }), a = await launch(t, { dir, base: g.base, env: { FLEET_TEST_HOME: dir } }); await ready(t, a, 1);
  await a.press('설정'); await a.press('Codex에 연결'); await a.says('Codex를 찾지 못했어요'); await a.press('Claude Code에 연결'); await a.says('Claude Code에 연결했어요'); assert.match(fs.readFileSync(log, 'utf8'), /mcp add --scope user grok-fleet -- .*grok-fleet-mcp/); assert.deepEqual(a.errors, []);
});
test('inside a disk image or a passing copy the app is not at home', () => {
  for (const f of ['/Volumes/Grok Fleet/Grok Fleet.app/Contents/MacOS/Grok Fleet', '/private/var/folders/ab/T/AppTranslocation/1-2/d/Grok Fleet.app/Contents/MacOS/Grok Fleet']) assert.ok(passingPlace(f));
  for (const f of ['/Applications/Grok Fleet.app/Contents/MacOS/Grok Fleet', '/Users/a/Applications/Grok Fleet.app/Contents/MacOS/Grok Fleet']) assert.ok(!passingPlace(f));
});
