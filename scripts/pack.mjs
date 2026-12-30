// Makes dist/Grok Fleet.app and a .dmg, signed for this Mac's developer. With --notarize Apple checks both as well (they are sent to Apple), so they open on other Macs.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { packager } from '@electron/packager';
import { flipFuses, FuseV1Options, FuseVersion } from '@electron/fuses';
import { createRequire } from 'node:module';
import { native } from './native.mjs';
const { sign } = await import(createRequire(createRequire(import.meta.url).resolve('@electron/packager')).resolve('@electron/osx-sign')), here = path.join(import.meta.dirname, '..'), dist = path.join(here, 'dist'), run = (c, ...a) => execFileSync(c, a, { stdio: ['ignore', 'pipe', 'inherit'] }).toString();
const { version } = JSON.parse(fs.readFileSync(path.join(here, 'package.json'), 'utf8')), arch = process.argv.slice(2).find(a => !a.startsWith('-')) ?? process.arch, notarize = process.argv.includes('--notarize');
fs.rmSync(dist, { recursive: true, force: true }); fs.mkdirSync(dist);

const set = path.join(dist, 'icon.iconset'); fs.mkdirSync(set);
for (const s of [16, 32, 128, 256, 512]) for (const k of [1, 2]) run('sips', '-z', `${s * k}`, `${s * k}`, path.join(here, 'build/icon.png'), '--out', path.join(set, `icon_${s}x${s}${k === 2 ? '@2x' : ''}.png`));
run('iconutil', '-c', 'icns', set, '-o', path.join(dist, 'icon.icns')); fs.rmSync(set, { recursive: true });

const WHY = '그록 화면에 다시 로그인하지 않도록, 크롬에 있는 그록 로그인만 가져와요.'; // shown by macOS when it asks about Chrome's data
const [out] = await packager({ dir: here, out: dist, name: 'Grok Fleet', platform: 'darwin', arch, asar: true, prune: true, extraResource: [...native({ arch }), path.join(here, 'src/mcp-tools.json')], appBundleId: 'com.lumpenop.grokfleet', appCategoryType: 'public.app-category.developer-tools', appVersion: version, icon: path.join(dist, 'icon.icns'), quiet: true,
  ignore: [/^\/(dist|dist-win|test|scripts|build|native|site|site-worker|node_modules|\.git)($|\/)/, /^\/(\.gitignore|\.engine-from|package-lock\.json|README\.md)$/, /^\/engine\/ui\.html$/], extendInfo: { CFBundleDevelopmentRegion: 'ko', CFBundleLocalizations: ['ko'], LSMinimumSystemVersion: '14.0', NSAppDataUsageDescription: WHY, NSSystemPolicyAppDataDetailedUsageDescription: WHY } });
const app = path.join(dist, 'Grok Fleet.app'); fs.renameSync(path.join(out, 'Grok Fleet.app'), app);
for (const f of ['LICENSE', 'LICENSES.chromium.html']) fs.renameSync(path.join(out, f), path.join(app, 'Contents/Resources', f === 'LICENSE' ? 'LICENSE.electron.txt' : f)); // what is inside asks for these to come along
fs.rmSync(out, { recursive: true }); fs.rmSync(path.join(dist, 'icon.icns'));
// The packed app runs only its own sealed code: not as plain Node, not with options or a debugger from outside.
await flipFuses(app, { version: FuseVersion.V1, resetAdHocDarwinSignature: false, [FuseV1Options.RunAsNode]: false, [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false, [FuseV1Options.EnableNodeCliInspectArguments]: false, [FuseV1Options.EnableCookieEncryption]: true, [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true, [FuseV1Options.OnlyLoadAppFromAsar]: true, [FuseV1Options.GrantFileProtocolExtraPrivileges]: false });
const who = run('security', 'find-identity', '-v', '-p', 'codesigning').match(/"(Developer ID Application: [^"]+)"/)?.[1]; if (!who) throw new Error('서명할 Developer ID가 없습니다.');
await sign({ app, identity: who, platform: 'darwin' }); run('codesign', '--verify', '--deep', '--strict', app);
// The sign-in for Apple is kept in the keychain by notarytool itself (`notarytool store-credentials`); only its name is used here.
function approve(file, staple = file) {
  const r = JSON.parse(run('xcrun', 'notarytool', 'submit', file, '--keychain-profile', process.env.NOTARY_PROFILE ?? 'mya-notary', '--wait', '--output-format', 'json'));
  if (r.status !== 'Accepted') throw new Error(`Apple 공증이 되지 않았습니다: ${r.status} (${r.id})`);
  run('xcrun', 'stapler', 'staple', staple); run('xcrun', 'stapler', 'validate', staple); console.log(`공증 ${path.basename(staple)} ${r.id}`);
}
if (notarize) { const zip = path.join(dist, 'app.zip'); run('ditto', '-c', '-k', '--keepParent', app, zip); approve(zip, app); fs.rmSync(zip); run('spctl', '-a', '-t', 'exec', app); run('ditto', '-c', '-k', '--keepParent', app, path.join(dist, `Grok Fleet ${version} ${arch}.zip`)); } // the approved app, for the update inside the app
const room = path.join(dist, 'dmg'), dmg = path.join(dist, `Grok Fleet ${version} ${arch}.dmg`); fs.mkdirSync(room); run('ditto', app, path.join(room, 'Grok Fleet.app')); fs.symlinkSync('/Applications', path.join(room, 'Applications'));
run('hdiutil', 'create', '-volname', 'Grok Fleet', '-srcfolder', room, '-format', 'ULFO', '-ov', `${room}.dmg`); fs.copyFileSync(`${room}.dmg`, dmg); fs.rmSync(`${room}.dmg`); fs.rmSync(room, { recursive: true }); // a copy: macOS's helper can go on holding the file it made, and sending that one to Apple then waits forever
run('codesign', '--sign', who, '--timestamp', dmg); if (notarize) { approve(dmg); run('spctl', '-a', '-t', 'open', '--context', 'context:primary-signature', dmg); }
console.log(app, dmg, `${Math.round(fs.statSync(dmg).size / 1e6)}MB`);
