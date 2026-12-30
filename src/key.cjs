// Where the Grok Build key is kept. In order: this app (sealed with the Mac's keychain, or on Windows with the person's own Windows sign-in), the file `grok-fleet setup` made, Mya Browser.
// The page never gets the value back, only which of these is used.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { spawn } = require('node:child_process');

function keyStore({ dir, root, safe, mya = path.join(os.homedir(), '.local/bin/mya-secret') }) {
  const file = path.join(dir, 'key.bin'), choice = path.join(dir, 'key-source.json');
  const has = f => { try { return fs.statSync(f).size > 0; } catch { return false; } };
  let link = null;

  // Mya never gives the key out. It runs a program with a one-time token and a local address instead: this one only passes those two on
  // and stays, because they work for as long as it does. It ends with the app, when its input closes.
  function openMya() {
    return new Promise(done => {
      const p = spawn(mya, ['run', '--', '/bin/sh', '-c', 'printf "%s\\n%s\\n" "$GROK_BUILD_BASE_URL" "$GROK_BUILD_API_KEY"; exec cat >/dev/null'], { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, GROK_BUILD_API_KEY: 'mya://Grok%20Build' } });
      let out = '', err = '';
      p.on('error', () => done({ gone: true })); p.stdin.on('error', () => {});
      p.stderr.on('data', d => { err = (err + d).slice(-2000); });
      p.stdout.on('data', d => { out += d; const [base, key, end] = out.split('\n'); if (end !== undefined) done({ base, key, p }); });
      p.on('close', () => { if (link?.p === p) { link = null; api.onLost?.(); } done({ missing: /LOCAL_REF_NOT_FOUND/.test(err) }); });
    });
  }
  async function viaMya() {
    if (link) return link;
    for (let n = 0; n < 4; n++) { const r = await openMya(); if (r.key) return link = r; if (r.gone || r.missing) return null; }
    return null;
  }
  async function unseal() {
    const { result, shouldReEncrypt } = await safe.decryptStringAsync(fs.readFileSync(file));
    if (shouldReEncrypt) await api.save(result).catch(() => {});
    return result;
  }
  const api = {
    onLost: null,
    // What the helpers start with: { source, key, base }. No key for the file: the helper reads that itself.
    async open() {
      let chosen; try { chosen = JSON.parse(fs.readFileSync(choice, 'utf8')).source; } catch {}
      if (has(file) && chosen !== 'mya') { try { return { source: 'app', key: await unseal() }; } catch { return { source: null, broken: true }; } }
      if (chosen !== 'mya' && has(path.join(root, 'key'))) return { source: 'file' };
      if (chosen === 'mya') { const m = await viaMya(); return m ? { source: 'mya', key: m.key, base: m.base } : { source: null, broken: true }; }
      return { source: null };
    },
    async myaHas() { return has(mya) && Boolean(await viaMya()); },
    useMya() { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(choice, JSON.stringify({ source: 'mya' })); },
    async save(value) {
      if (!await safe.isAsyncEncryptionAvailable()) throw new Error(process.platform === 'win32' ? '이 PC에서 키를 암호화할 수 없어서 저장하지 못했어요.' : '이 Mac의 키체인을 쓸 수 없어서 저장하지 못했어요.');
      const sealed = await safe.encryptStringAsync(value);
      fs.mkdirSync(dir, { recursive: true }); fs.rmSync(choice, { force: true }); fs.writeFileSync(file, sealed, { mode: 0o600 });
    },
    forget() { fs.rmSync(file, { force: true }); fs.rmSync(choice, { force: true }); api.close(); },
    close() { const p = link?.p; link = null; p?.stdin.end(); p?.kill(); },
  };
  return api;
}
module.exports = { keyStore };
