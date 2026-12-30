// Makes dist-win/Grok-Fleet-Setup-<version>.exe on this Mac, for 64-bit Windows 10 and later. It carries no publisher's signature yet, so Windows warns the first time it is opened.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { packager } from '@electron/packager';
import { flipFuses, FuseV1Options, FuseVersion } from '@electron/fuses';
import { windowsHelper } from './native.mjs';
const here = path.join(import.meta.dirname, '..'), dist = path.join(here, 'dist-win'), run = (c, ...a) => execFileSync(c, a, { stdio: ['ignore', 'pipe', 'inherit'] }).toString(), { version } = JSON.parse(fs.readFileSync(path.join(here, 'package.json'), 'utf8'));
fs.rmSync(dist, { recursive: true, force: true }); fs.mkdirSync(dist);

// An .ico is a short list and then the pictures themselves, as PNG.
const sizes = [16, 24, 32, 48, 64, 128, 256], pics = sizes.map(s => { const f = path.join(dist, `${s}.png`); run('sips', '-z', `${s}`, `${s}`, path.join(here, 'build/icon.png'), '--out', f); const b = fs.readFileSync(f); fs.rmSync(f); return b; }), head = Buffer.alloc(6 + 16 * sizes.length); head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4);
let at = head.length; sizes.forEach((s, i) => { const o = 6 + 16 * i; head[o] = head[o + 1] = s % 256; head.writeUInt16LE(1, o + 4); head.writeUInt16LE(32, o + 6); head.writeUInt32LE(pics[i].length, o + 8); head.writeUInt32LE(at, o + 12); at += pics[i].length; });
const icon = path.join(dist, 'icon.ico'); fs.writeFileSync(icon, Buffer.concat([head, ...pics]));

const [out] = await packager({ dir: here, out: dist, name: 'Grok Fleet', platform: 'win32', arch: 'x64', asar: true, prune: true, extraResource: [windowsHelper(), path.join(here, 'src/mcp-tools.json')], appVersion: version, appCopyright: 'lumpen', icon, quiet: true,
  win32metadata: { CompanyName: 'lumpen', ProductName: 'Grok Fleet', FileDescription: 'Grok Fleet', OriginalFilename: 'Grok Fleet.exe', InternalName: 'Grok Fleet' },
  ignore: [/^\/(dist|dist-win|test|scripts|build|native|site|site-worker|node_modules|\.git)($|\/)/, /^\/(\.gitignore|\.engine-from|package-lock\.json|README\.md)$/, /^\/engine\/ui\.html$/] });
fs.renameSync(path.join(out, 'LICENSE'), path.join(out, 'LICENSE.electron.txt'));
await flipFuses(path.join(out, 'Grok Fleet.exe'), { version: FuseVersion.V1, [FuseV1Options.RunAsNode]: false, [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false, [FuseV1Options.EnableNodeCliInspectArguments]: false, [FuseV1Options.EnableCookieEncryption]: true, [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true, [FuseV1Options.OnlyLoadAppFromAsar]: true, [FuseV1Options.GrantFileProtocolExtraPrivileges]: false });
const kb = Math.round(fs.readdirSync(out, { recursive: true, withFileTypes: true }).filter(f => f.isFile()).reduce((n, f) => n + fs.statSync(path.join(f.parentPath, f.name)).size, 0) / 1024), setup = path.join(dist, `Grok-Fleet-Setup-${version}.exe`);
execFileSync('makensis', ['-V2', '-WX', '-INPUTCHARSET', 'UTF8', `-DVERSION=${version}`, `-DFROM=${out}`, `-DOUT=${setup}`, `-DICON=${icon}`, `-DKB=${kb}`, path.join(here, 'scripts/win.nsi')], { stdio: ['ignore', 'inherit', 'inherit'], env: { ...process.env, LC_ALL: 'en_US.UTF-8' } }); fs.rmSync(icon);
console.log(setup, `${Math.round(fs.statSync(setup).size / 1e6)}MB`);
