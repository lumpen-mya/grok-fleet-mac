// Presses the app's menu for a test: a label comes in a file, what the menu and the windows are like goes out in another.
const fs = require('node:fs'), at = process.env.FLEET_TEST_ASK;
const WINDOWS = process.platform === 'win32', lights = []; let heard = false; // what the app asked of the three buttons of a Mac window, in order: where they really are cannot be read
const hear = () => { heard = true; const { BrowserWindow: { prototype: p } } = require('electron'); for (const k of ['setWindowButtonVisibility', 'setWindowButtonPosition']) { const was = p[k]; if (was) p[k] = function (v) { lights.push(v); return was.call(this, v); }; } };
if (process.type === 'browser' && at) setInterval(() => {
  if (!heard) hear();
  let label; try { label = fs.readFileSync(at, 'utf8'); fs.rmSync(at); } catch { return; }
  const { BrowserWindow, Menu } = require('electron'), all = m => m.items.flatMap(i => [i, ...(i.submenu ? all(i.submenu) : [])]), items = all(Menu.getApplicationMenu());
  const out = { lights, items: items.filter(i => / 창으로 보기$/.test(i.label)).map(i => [i.label, i.enabled]), windows: BrowserWindow.getAllWindows().map(w => ({ top: w.isAlwaysOnTop(), resizable: w.isResizable(), maximizable: w.isMaximizable(), full: w.isFullScreenable() })) };
  if (label === 'shutdown') WINDOWS ? BrowserWindow.getAllWindows()[0].emit('session-end') : require('electron').powerMonitor.emit('shutdown');
  if (label === 'moved') for (const w of BrowserWindow.getAllWindows()) w.emit('moved');
  items.find(i => i.label === label)?.click(); fs.writeFileSync(`${at}.tmp2`, JSON.stringify(out)); fs.renameSync(`${at}.tmp2`, `${at}.done`);
}, 40);
