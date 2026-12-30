// The work itself is done by grok-fleet (engine/), shared with the terminal command. Its author keeps it in a folder of its own, named in .engine-from or GROK_FLEET_ENGINE, and it is copied in from there when the app is started or packed. Without either, the one here is used as it is.
import fs from 'node:fs';
import path from 'node:path';
const here = path.join(import.meta.dirname, '..'), note = path.join(here, '.engine-from'), from = process.env.GROK_FLEET_ENGINE || (fs.existsSync(note) && fs.readFileSync(note, 'utf8').trim());
if (from) for (const f of ['grok-fleet.mjs', 'ui.mjs', 'ui.html', 'runner.sh']) fs.copyFileSync(path.join(from, f), path.join(here, 'engine', f));
