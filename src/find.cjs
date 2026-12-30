// Where a command such as `claude` is on this Mac. An app opened from the Finder does not get the PATH of the person's terminal,
// so tools put there by nvm, fnm, volta and the like are looked for the way the terminal would, then in the places they are known to use.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { spawn } = require('node:child_process');
const runs = f => { try { fs.accessSync(f, fs.constants.X_OK); return fs.statSync(f).isFile(); } catch { return false; } };
const newest = (dir, tail) => { try { return fs.readdirSync(dir).sort((a, b) => b.localeCompare(a, undefined, { numeric: true })).map(n => path.join(dir, n, tail)); } catch { return []; } };
const WIN = process.platform === 'win32', usual = home => WIN ? [path.join(home, '.local/bin'), path.join(home, 'AppData/Roaming/npm'), path.join(home, 'AppData/Local/Volta/bin'), path.join(home, '.bun/bin'), path.join(home, 'AppData/Local/pnpm')] : [path.join(home, '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin'];
const known = home => ['.claude/local', '.volta/bin', '.bun/bin', '.asdf/shims', '.local/share/mise/shims', '.npm-global/bin', 'Library/pnpm'].map(d => path.join(home, d))
  .concat(newest(path.join(home, '.nvm/versions/node'), 'bin'), ...['.local/share/fnm', 'Library/Application Support/fnm', '.fnm'].map(d => newest(path.join(home, d, 'node-versions'), 'installation/bin')));
// The PATH of a new terminal window. Only that one line is asked for, so nothing else in the person's settings is read.
const ofTerminal = (shell, env, ms = 6000) => new Promise(done => {
  let all = ''; const p = spawn(shell, ['-ilc', 'echo; echo FLEET-PATH; /usr/bin/printenv PATH; echo FLEET-END'], { env, stdio: ['ignore', 'pipe', 'ignore'], detached: true });
  const end = () => { clearTimeout(late); try { process.kill(-p.pid, 'SIGKILL'); } catch {} p.stdout.destroy(); done(all.match(/\nFLEET-PATH\r?\n(.*)\r?\nFLEET-END/)?.[1].split(':').filter(d => path.isAbsolute(d)) ?? []); }, late = setTimeout(end, ms); // a shell that waits for something is left behind
  p.on('error', end); p.on('close', end); p.stdout.setEncoding('utf8').on('data', d => { all += d; if (/\nFLEET-END/.test(all)) end(); });
});
const SYSTEM = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32'), CMD = path.join(SYSTEM, 'cmd.exe');
// How a found command is started. On Windows npm leaves a .cmd file, which only cmd.exe can run; each word is put in quotes for it.
const how = (bin, args) => (/\.cmd$/i.test(bin) ? [CMD, ['/d', '/s', '/c', `"${[bin, ...args].map(a => `"${a}"`).join(' ')}"`], { windowsVerbatimArguments: true }] : [bin, args, {}]);
function onWindows(name, env, first) { // an app there gets the person's own PATH, so there is no terminal to ask
  const dirs = [...first, ...(env.PATH ?? env.Path ?? '').split(';').map(d => d.replace(/^"|"$/g, '')).filter(d => path.isAbsolute(d))];
  for (const d of dirs) for (const x of ['.exe', '.cmd']) if (runs(path.join(d, name + x))) return { bin: path.join(d, name + x), PATH: [...new Set([d, ...dirs, SYSTEM])].join(';') };
  return null;
}
async function find(name, { env = process.env, home = os.homedir(), shell = WIN ? null : env.SHELL || os.userInfo().shell || '/bin/zsh', first = usual(home) } = {}) {
  if (WIN) return onWindows(name, env, first);
  const now = [...first, ...(env.PATH ?? '').split(':').filter(Boolean)]; // the quick look comes first: most Macs need no more
  for (const more of [() => [], () => ofTerminal(shell, env), () => known(home)]) {
    const dirs = [...await more(), ...now], at = dirs.find(d => runs(path.join(d, name)));
    if (at) return { bin: path.join(at, name), PATH: [...new Set([at, ...dirs, '/usr/bin', '/bin'])].join(':') }; // its own folder first: node, which runs it, lives there too
  }
  return null;
}
// Is the app where it will still be tomorrow? Opened inside a disk image, or by macOS in a passing copy, it is not.
const passingPlace = exe => /^\/Volumes\/|\/AppTranslocation\//.test(exe);
module.exports = { find, passingPlace, how, CMD };
