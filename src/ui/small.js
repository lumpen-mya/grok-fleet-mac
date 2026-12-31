'use strict';
// The small window: one row for each machine and a field to give work. It uses the helpers of app.js, which draws nothing here.
if (SMALL) (() => {
  let now = null, asks = { ai: 'grok', text: '' }, picked = null, first = null, opened = null, folded = false, wrong = '', told = '', size = ''; // picked: by the person; first: what is given work until then
  const rows = new Map(), whole = new Map(), quiet = () => {}, off = m => STATE[m.status]?.[1] === 'off', put = (n, t) => { if (n.textContent !== t) n.textContent = t; };
  document.documentElement.classList.add('small'); document.body.classList.add('view'); $('strip').hidden = true; // laid out like the screens: what is in the middle scrolls, the rest stays

  // ---------- what stays as it is ----------
  const named = (sign, name, f) => { const b = icon(line(sign), name, f); b.classList.add('ic'); return b; }, grow = () => named('grow', '큰 창으로 보기', () => call('big').catch(quiet));
  const count = el('b'), list = el('ul', { className: 'mlist' }), fold = named('fold', '한 줄로 접기', () => turn(true)), err = el('p', { className: 'merr', hidden: true });
  const head = el('header', { className: 'mhead' }, count, fold, grow(), WIN ? named('close', '닫기', () => window.close()) : null), mid = el('div', { className: 'mrows' }, list);
  const what = el('textarea', { rows: 1, oninput: () => { asks.text = what.value; told = ''; tall(); paint(); } }), to = el('select', { onchange: () => { picked = to.value; paint(); } }), send = named('up', '보내기', give);
  const foot = el('div', { className: 'mfoot' }, err, el('div', { className: 'mask' }, el('span', { className: 'to' }, to, line('down')), what, send)), full = el('div', { className: 'mfull' }, head, mid, foot);
  const tiles = el('span', { className: 'ts', ariaHidden: 'true' }), says = el('b'), bar = el('button', { type: 'button', className: 'mline', onclick: () => turn(false) }, tiles, says), pill = el('div', { className: 'mpill', hidden: true }, bar, grow());
  send.classList.add('send'); to.setAttribute('aria-label', '일할 기기'); count.setAttribute('role', 'status'); err.setAttribute('role', 'alert'); $('main').replaceChildren(full, pill);
  what.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); give(); } }; // 229: a syllable is still being put together
  const tall = () => { what.style.height = 'auto'; what.style.height = `${Math.min(what.scrollHeight, 96)}px`; };

  // ---------- giving work ----------
  const usable = () => now.machines.filter(m => !off(m));
  function target() { // it does not change under words that are being typed
    const can = usable(), has = id => can.some(m => m.id === id); if (has(picked)) return picked; picked = null;
    if (!(asks.text.trim() && has(first))) first = (can.find(m => !busy(m)) ?? can[0])?.id ?? null; return first;
  }
  async function give() {
    const text = asks.text, on = now && target(); if (!text.trim() || send.disabled) return; send.disabled = true; told = '';
    try { if (!on) throw new Error('일할 수 있는 기기가 없어요.'); await call('runEach', { kind: asks.ai === 'command' ? 'command' : 'ai', ai: asks.ai, what: text, machines: [on] }); if (asks.text === text) { asks.text = what.value = ''; tall(); } } catch (e) { told = e.message; }
    send.disabled = false; paint();
  }
  let kept = ''; const keep = () => { const k = { text: asks.text, pick: picked, aim: target() }, s = JSON.stringify(k); if (s !== kept) { kept = s; call('keep', k).catch(quiet); } }; // so nothing typed is lost when the window changes

  // ---------- one row ----------
  const jobOf = x => now.jobs.find(j => j.name === x?.job), asked = x => x.item ?? (askAi(jobOf(x) ?? {}) || x.job), lasted = t => { const m = Math.floor((Date.now() - t) / 60_000); return m < 1 ? '' : ` · ${m < 60 ? `${m}분` : `${Math.floor(m / 60)}시간`}`; };
  const fresh = m => m.unread && !busy(m);
  function told1(m) { // its look, its state, and the line below
    const bad = m.last?.wrong ? 'bad' : '', word = STATE[m.status]?.[0] ?? '확인 안 됨';
    if (busy(m)) { const given = m.now && jobOf(m.now)?.given; return ['busy', `일하는 중${given ? lasted(given) : ''}`, m.now ? asked(m.now) : '그록 화면에서 시킨 일을 하고 있어요']; }
    if (m.unread) return [`new ${bad}`, bad ? '실패' : '답 도착', (bad ? why(m.last.text) : bare(m.last.text)) || '답 없이 끝났어요.'];
    if (opened === m.id && m.last) return [`read ${bad} ${off(m) ? 'off' : ''}`, off(m) ? word : ago(m.last.at), asked(m.last)];
    return [off(m) ? 'off' : '', word, m.last ? `마지막으로 시킨 일 ${ago(m.last.at)}` : '아직 시킨 일이 없어요'];
  }
  const sign = cls => (/new|read/.test(cls) ? [line(cls.includes('bad') ? 'wrong' : 'check')] : []), tile = () => el('span', { className: 'tile', ariaHidden: 'true' });
  function row(m) {
    const t = tile(), n = el('span', { className: 'n' }), s = el('span', { className: 's' }), w = el('span', { className: 'w' }), box = el('div', { className: 'mopen', id: `o-${m.id}`, hidden: true }), b = el('button', { type: 'button', className: 'mrow', onclick: () => press(m.id) }, t, n, s, w);
    b.setAttribute('aria-controls', box.id); return { li: el('li', {}, b, box), b, t, n, s, w, box, cls: null, key: null, step: null };
  }
  function dress(r, cls, base) { if (r.cls === cls) return; r.cls = cls; r.b.className = `${base} ${cls}`; r.t.replaceChildren(...sign(cls)); }
  function press(id) {
    opened = opened === id ? null : id; const m = now.machines.find(x => x.id === id); if (m && !off(m)) picked = id;
    paint(); if (opened) rows.get(id)?.li.scrollIntoView({ block: 'nearest' });
  }
  // What was asked in full, or the whole answer: fetched once, and the short one is shown until then.
  const load = (key, op, job) => { if (whole.has(key)) return; whole.set(key, null); call(op, job).then(v => { whole.set(key, v); paint(); }, () => { setTimeout(() => whole.delete(key), 5000); }); };
  function inside(r, m) {
    const on = busy(m), x = on ? m.now : m.last, job = jobOf(x), key = job && (on ? `ask:${job.name}` : `${job.name}@${job.at}`); if (key) load(key, on ? 'asked' : 'answers', job.name);
    const got = key && whole.get(key), look = JSON.stringify([m.id, on, key, Boolean(got), !on && x?.text]);
    if (r.key !== look) {
      r.key = look; r.step = null; const go = el('button', { type: 'button', className: 'mbig', onclick: () => call('big', !on && x ? { job: x.job } : { machine: m.id }).catch(quiet) }, '큰 창에서 보기'), bubble = (cls, ...kids) => el('div', { className: `answer ${cls}`, tabIndex: 0 }, ...kids);
      if (on) r.box.replaceChildren(...(x ? [bubble('ask1', (got || job?.ask || asked(x)).replaceAll('{item}', x.item ?? '○○')), r.step = el('p', { className: 'mstep' })] : []), go);
      else { const a = got?.[m.piece], text = a?.text || (x && !x.wrong ? x.text : ''); r.box.replaceChildren(...(x?.wrong ? [bubble('wrong', why(x.text) || '실패')] : []), ...(text ? [a?.kind === 'log' ? bubble('log', text) : bubble('md', markdown(text))] : x && !x.wrong ? [bubble('md', '답 없이 끝났어요.')] : []), go); }
    }
    if (r.step) { const s = onNow(m); put(r.step, s); r.step.hidden = !s; }
  }

  // ---------- drawing ----------
  // Rows are written into, not made anew: what is typed, selected, scrolled or held by the keyboard stays.
  function paint() {
    if (!now?.machines || old) return; const { machines } = now, on = machines.filter(busy).length;
    const seen = machines.find(m => m.id === opened); if (!seen) opened = null; else if (!folded && fresh(seen)) { seen.unread = false; call('seen', seen.id).catch(quiet); }
    const news = machines.filter(fresh), bad = news.filter(m => m.last.wrong), good = news.filter(m => !m.last.wrong), rest = on ? `${on}대 일하는 중` : '모두 쉬는 중'; put(count, rest);
    put(says, [good.length > 1 ? `답 ${good.length}개 도착` : good.length ? `${good[0].name} 답 도착` : '', bad.length > 1 ? `${bad.length}개 실패` : bad.length ? `${bad[0].name} 실패` : ''].filter(Boolean).join(' · ') || rest);
    for (const [id, r] of rows) if (!machines.some(m => m.id === id)) { r.li.remove(); rows.delete(id); }
    machines.forEach((m, i) => {
      const r = rows.get(m.id) ?? row(m), [cls, state, below] = told1(m), open = opened === m.id; rows.set(m.id, r); if (list.children[i] !== r.li) list.insertBefore(r.li, list.children[i] ?? null);
      dress(r, cls.trim(), 'mrow'); put(r.n, m.name); put(r.s, state); put(r.w, below); r.w.hidden = open && busy(m) && Boolean(m.now); // it is said in full below
      r.b.setAttribute('aria-expanded', String(open)); r.b.setAttribute('aria-label', `${m.name}, ${state}, ${below}`); r.box.hidden = !open; if (open) inside(r, m); else if (r.key) { r.key = null; r.box.replaceChildren(); }
    });
    const few = machines.slice(0, 8); while (tiles.children.length > few.length) tiles.lastChild.remove(); while (tiles.children.length < few.length) tiles.append(tile());
    few.forEach((m, i) => { const t = tiles.children[i], cls = busy(m) ? 'busy' : fresh(m) ? `new ${m.last.wrong ? 'bad' : ''}` : ''; if (t.dataset.cls !== cls) { t.dataset.cls = cls; t.className = `tile ${cls}`; t.replaceChildren(...sign(cls)); } });
    const can = usable(), names = JSON.stringify(can.map(m => [m.id, m.name])), aim = target(); if (to.dataset.names !== names) { to.dataset.names = names; to.replaceChildren(...can.map(m => el('option', { value: m.id }, m.name))); } if (to.value !== aim) to.value = aim ?? ''; to.parentNode.hidden = !can.length;
    const say = told || now.error || ''; if (say !== wrong) { wrong = say; err.textContent = say; err.hidden = !say; }
    keep(); measure();
  }
  function turn(yes) { folded = yes; if (yes) opened = null; full.hidden = yes; pill.hidden = !yes; size = ''; paint(); measure(); (yes ? bar : fold).focus({ preventScroll: true }); call('fold', yes).catch(quiet); }
  // The window is as big as what is in it.
  function measure() {
    const [width, height] = folded ? [Math.ceil(pill.getBoundingClientRect().width), 44] : [320, Math.ceil(head.offsetHeight + list.offsetHeight + foot.offsetHeight)], s = `${width}x${height}`; if (s === size || !begun || old) return; size = s; call('size', { width, height }).catch(quiet);
  }
  let begun = false; const watch = new ResizeObserver(measure); for (const n of [list, foot, pill]) watch.observe(n);
  setInterval(paint, 15_000); // the minutes go on

  let shut = false; // the window had the size of the other page meanwhile
  fleet.onState(s => { if (halt(s.update)) { shut = true; return; } if (shut) { shut = false; size = ''; if (!waiting) call('fold', folded).catch(quiet); } if (waiting) { waiting = false; return enter(started).catch(quiet); } now = s; if (s.machines) begun = true; paint(); });
  fleet.onView(v => { if (old) return; if (v.compose) { if (folded) turn(false); what.focus(); } });
  const started = ({ carry, ...s }) => {
    asks = { ai: carry.ai, text: carry.text }; what.value = asks.text; picked = carry.pick; folded = carry.folded; full.hidden = folded; pill.hidden = !folded; tall();
    what.placeholder = { grok: '시킬 일', claude: 'Claude에게 시킬 일', codex: 'Codex에게 시킬 일', command: '실행할 명령' }[asks.ai]; what.setAttribute('aria-label', what.placeholder);
    if (!now?.machines) now = s; if (now.machines) begun = true; paint();
  };
  enter(started).catch(e => { begun = true; err.textContent = e.message; err.hidden = false; measure(); });
})();
