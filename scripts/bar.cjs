// Draws the menu bar icon from build/bar.svg, at rest and at work, for both kinds of screens: `npx electron scripts/bar.cjs`. Needed only after the drawing was changed.
const { app, BrowserWindow } = require('electron'), fs = require('node:fs'), path = require('node:path'), here = path.join(__dirname, '..');
app.setPath('userData', fs.mkdtempSync(path.join(app.getPath('temp'), 'fleet-bar-'))); app.dock?.hide();
app.whenReady().then(async () => {
  const svg = fs.readFileSync(path.join(here, 'build/bar.svg'), 'utf8'), rest = svg.replace(/<g id="(hole|dot)">.*?<\/g>/g, ''), w = new BrowserWindow({ show: false }); await w.loadURL('data:text/html,');
  for (const [name, from] of [['barTemplate', rest], ['barBusyTemplate', svg]]) for (const k of [1, 2]) {
    const url = await w.webContents.executeJavaScript(`(async () => { const i = new Image(); i.src = 'data:image/svg+xml;base64,${Buffer.from(from).toString('base64')}'; await i.decode(); const c = document.createElement('canvas'); c.width = c.height = ${18 * k}; c.getContext('2d').drawImage(i, 0, 0, ${18 * k}, ${18 * k}); return c.toDataURL(); })()`);
    fs.writeFileSync(path.join(here, 'src/ui', `${name}${k === 2 ? '@2x' : ''}.png`), Buffer.from(url.split(',')[1], 'base64'));
  }
  app.quit();
});
