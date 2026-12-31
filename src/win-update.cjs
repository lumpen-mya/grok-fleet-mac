// Fetching and putting in a new version on Windows, with the same words as Electron's own updater on a Mac (which Windows does not have for our kind of installer).
// The installer is taken only from the list's own site, with the size and SHA-256 the list gives, and is checked once more right before it is started.
const fs = require('node:fs'), path = require('node:path'), { EventEmitter } = require('node:events'), { createHash } = require('node:crypto'), { spawn } = require('node:child_process');
const MOST = 400e6;
// Said at once when it cannot be started, before the app is gone for nothing.
const launch = (f, args) => { const p = spawn(f, args, { detached: true, stdio: 'ignore' }); p.on('error', () => {}); if (!p.pid) throw new Error('새 버전을 설치하지 못했어요. 다운로드 페이지에서 받아 주세요.'); return p; };
function winUpdater({ dir, fetch, quit, start = launch }) {
  const on = new EventEmitter(); let feed = null, got = null;
  const sha = f => createHash('sha256').update(fs.readFileSync(f)).digest('hex'), get = async (u, ms) => { const r = await fetch(u, { credentials: 'omit', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(ms) }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r; };
  async function take() {
    const list = JSON.parse(await (await get(feed, 15_000)).text()), to = list.releases.find(r => r.version === list.currentRelease).updateTo, url = new URL(to.url);
    if (url.origin !== new URL(feed).origin || !/^\d+\.\d+\.\d+$/.test(to.version) || !/^[0-9a-f]{64}$/.test(to.sha256) || !(to.size > 0 && to.size < MOST)) throw new Error('not a list of versions');
    const file = path.join(dir, `Grok-Fleet-Setup-${to.version}.exe`); try { if (fs.statSync(file).size === to.size && sha(file) === to.sha256) { got = { file, sha256: to.sha256 }; return; } } catch {} // the very file is here already. It may even be running still, waiting for this app to be closed
    fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
    const out = fs.createWriteStream(file, { flags: 'wx' }), broken = new Promise((_, no) => out.on('error', no)); broken.catch(() => {}); let size = 0;
    try { for await (const part of (await get(url.href, 20 * 60_000)).body) { size += part.length; if (size > to.size) throw new Error('too long'); if (!out.write(part)) await Promise.race([new Promise(ok => out.once('drain', ok)), broken]); } await Promise.race([new Promise(ok => out.end(ok)), broken]); } finally { if (!out.closed) await new Promise(ok => { out.once('close', ok); out.destroy(); }); } // let go of the file for sure, or trying again at once finds it there
    if (size !== to.size || sha(file) !== to.sha256) { fs.rmSync(file, { force: true }); throw new Error('not the file in the list'); }
    got = { file, sha256: to.sha256 };
  }
  const run = args => { if (!got || !fs.existsSync(got.file) || sha(got.file) !== got.sha256) throw new Error('받은 파일이 바뀌었어요. 다운로드 페이지에서 다시 받아 주세요.'); start(got.file, args).unref?.(); };
  return Object.assign(on, {
    setFeedURL: o => { feed = o.url; },
    checkForUpdates: () => { take().then(() => on.emit('update-downloaded'), e => on.emit('error', e)); },
    quitAndInstall: () => { run(['/S', '/RUN']); quit(); }, // it waits for this app to be gone, puts the new one in and opens it
    installOnQuit: () => run(['/S']), // the app is going already, and stays closed
  });
}
module.exports = { winUpdater };
