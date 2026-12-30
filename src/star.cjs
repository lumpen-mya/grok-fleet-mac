// Asks for a star on GitHub the way a store asks for a review: only after the app has been of use for some days, twice at the very most, and never again once the person went there.
const fs = require('node:fs');
const DAY = 86_400_000, JOBS = 5, DAYS = 3, AGAIN = 60, TIMES = 2;
function stars({ file, now = Date.now }) {
  let s = {}; try { const o = JSON.parse(fs.readFileSync(file, 'utf8')); if (o && typeof o === 'object') s = o; } catch {}
  const n = k => (Number.isFinite(s[k]) ? s[k] : 0), keep = more => { s = { ...s, ...more }; try { fs.writeFileSync(file, JSON.stringify(s)); } catch {} };
  if (!n('since') || n('since') > now()) keep({ since: now() });
  return {
    worked: () => { if (n('jobs') < JOBS) keep({ jobs: n('jobs') + 1 }); },
    due: () => !s.over && n('jobs') >= JOBS && now() - n('since') >= DAYS * DAY && n('times') < TIMES && (!n('times') || now() - n('asked') >= AGAIN * DAY),
    shown: () => keep({ asked: now(), times: n('times') + 1 }),
    over: () => keep({ over: true }),
  };
}
module.exports = { stars };
