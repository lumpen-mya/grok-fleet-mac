// Stands in for the menu bar and the Dock in the tests: nothing of it is seen. What to do comes in a file, how it is then goes out in another.
const { app, BrowserWindow } = require('electron'), fs = require('node:fs'), path = require('node:path'), at = process.env.FLEET_TEST_BAR_AT;
let tray = null; const kinds = []; // what the app asked of the Dock, in order
class Tray {
  constructor(icon) { tray = this; this.icon = icon; this.on = (e, f) => { (this.does ??= {})[e] = f; }; }
  setToolTip() {} setImage(icon) { this.icon = icon; } setContextMenu(m) { this.menu = m; } destroy() { tray = null; }
}
const open = () => { if (!tray) return null; tray.does['mouse-down'](); return tray.menu; };
const DO = { // `front`: started once more by a person, which brings it to the front; `behind`: by `open -g`
  front: () => { app.isActive = () => true; app.emit('activate', {}, false); }, behind: () => { app.isActive = () => false; app.emit('activate', {}, false); }, late: () => { app.isActive = () => false; app.emit('activate', {}, false); setTimeout(() => { app.isActive = () => true; }, 150); },
  close: () => { for (const w of BrowserWindow.getAllWindows()) w.close(); }, look: () => {},
};
if (at) setInterval(() => {
  let what; try { what = fs.readFileSync(`${at}.ask`, 'utf8'); fs.rmSync(`${at}.ask`); } catch { return; }
  if (DO[what]) DO[what](); else open()?.find(l => l.label === what && l.enabled !== false)?.click();
  const lines = open()?.map(l => (l.type === 'separator' ? '-' : [l.label, l.enabled !== false, ...(l.checked ? ['✓'] : [])])) ?? null;
  fs.writeFileSync(`${at}.tmp`, JSON.stringify({ icon: tray && path.basename(tray.icon), lines, kinds, windows: BrowserWindow.getAllWindows().length })); fs.renameSync(`${at}.tmp`, `${at}.done`);
}, 30);
module.exports = { Tray, kind: k => kinds.push(k) };
