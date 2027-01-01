// Running without a window, on a Mac only: an icon in the menu bar for as long as the app runs, and a Dock icon only while a window is open. Off until the person wants it.
// macOS gives an app its Dock icon before the app's own code runs; LSUIElement in Info.plist would stop that, but for everybody: the first start of every new version would then show nothing for seconds. So the app gives the icon back in its first lines instead.
const fs = require('node:fs'), path = require('node:path'), MAC = process.platform === 'darwin', JUST = 1000, MOMENT = 400;
// Kept over restarts. What is missing or cannot be read means off.
const wanted = (file, mac = MAC) => { try { return mac && JSON.parse(fs.readFileSync(file, 'utf8')).on === true; } catch { return false; } };
const says = ({ stopped, working }) => (stopped ? '업데이트가 필요해요' : working ? `${working}대 일하는 중` : '모두 쉬는 중');
const items = (now, act) => [{ label: says(now), enabled: false }, { type: 'separator' }, { label: '창 열기', click: act.open }, { label: '작은 창 열기', enabled: !now.stopped && now.small, click: act.small }, { label: '일 시키기', enabled: !now.stopped, click: act.compose }, { type: 'separator' },
  { label: '설정…', enabled: !now.stopped, click: act.settings }, { label: '업데이트 확인…', enabled: !now.stopped, click: act.update }, { label: '창 없이 실행', type: 'checkbox', checked: true, enabled: !now.stopped, click: act.off }, { type: 'separator' }, { label: '끝내기', click: act.quit }];
// Tray, picture, menu: Electron's own, or pretend ones. look: what the line says now; act: what the lines do; soon: told when the pointer comes near, so what the line says is fresh by the time it is read.
function bar({ file, on, Tray, picture, menu, look, act, soon = () => {} }) {
  let tray = null, drawn = null, open = false;
  const pictures = {}, icon = busy => (pictures[busy] ??= picture(path.join(__dirname, 'ui', busy ? 'barBusyTemplate.png' : 'barTemplate.png')));
  function draw(anew) { // what it shows, after each look; and the menu anew when it is pressed, right before it opens, so no line in it is an old one
    if (!tray) return; const now = look(), is = JSON.stringify(now), busy = !now.stopped && now.working > 0; if (drawn?.busy !== busy) tray.setImage(icon(busy));
    if (!open && (anew === true || drawn?.is !== is)) { const m = menu(items(now, act)); m.on?.('menu-will-show', () => { open = true; }); m.on?.('menu-will-close', () => { open = false; }); tray.setContextMenu(m); drawn = { is, busy }; } else drawn = { is: drawn?.is, busy };
  }
  function show() { if (!on || tray) return; drawn = null; open = false; tray = new Tray(icon(false)); tray.setToolTip('Grok Fleet'); tray.on('mouse-down', () => draw(true)); tray.on('mouse-enter', soon); draw(); }
  return { get on() { return on; }, show, draw, set(yes) { fs.writeFileSync(file, JSON.stringify({ on: yes })); on = yes; if (yes) return show(); tray?.destroy(); tray = null; } };
}
// `activate` comes when the app is started once more, which also brings it to the front. It comes too from `open -g` (the MCP helper), which does not, and may come from the first start and from the Dock icon coming or going.
function again({ active, open, now = Date.now, late = f => setTimeout(f, MOMENT) }) {
  let from = Infinity; const go = () => { if (now() < from) return true; if (!active()) return false; open(); return true; };
  return { quiet: () => { from = now() + JUST; }, came: () => { if (!go()) late(go); } }; // quiet: the app has just started, or its Dock icon just changed
}
module.exports = { bar, again, wanted, items, MAC };
