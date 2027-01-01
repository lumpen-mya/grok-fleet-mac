'use strict';
const $ = id => document.getElementById(id), sheet = $('sheet'), WIN = fleet.win, PC = WIN ? 'PC' : 'Mac', SMALL = location.search === '?small'; document.documentElement.classList.toggle('win', WIN);
const el = (tag, props = {}, ...kids) => { const { data, ...rest } = props, n = Object.assign(document.createElement(tag), rest); if (data) Object.assign(n.dataset, data); n.append(...kids.flat().filter(k => k !== null && k !== undefined && k !== false)); return n; };
const btn = (text, onclick, className = '') => el('button', { type: 'button', className: `btn ${className}`, onclick }, text);
const call = async (op, ...a) => { const r = await fleet[op](...a); if (r.error) throw new Error(r.error); return r.value; };
const AI = { grok: 'Grok', cursor: 'Grok', claude: 'Claude', codex: 'Codex', gemini: 'Gemini' };
const STATE = { IDLE: ['쉬는 중', ''], FINISHED: ['쉬는 중', ''], RUNNING: ['일하는 중', 'busy'], CREATING: ['켜는 중', 'busy'], WAITING_FOR_BACKGROUND_WORK: ['일하는 중', 'busy'], ERROR: ['오류', 'off'], EXPIRED: ['꺼짐', 'off'], GONE: ['없어짐', 'off'], ARCHIVED: ['보관됨', 'off'], UNKNOWN: ['확인 안 됨', ''] };
const BUSY = ['RUNNING', 'CREATING', 'WAITING_FOR_BACKGROUND_WORK'], PIECE = { pending: '기다리는 중', running: '하는 중', failed: '실패', lost: '실패', cancelled: '취소됨' };
const ago = t => { const m = Math.floor((Date.now() - t) / 60_000); return m < 1 ? '방금' : m < 60 ? `${m}분 전` : m < 1440 ? `${Math.floor(m / 60)}시간 전` : `${Math.floor(m / 1440)}일 전`; };
const FEW = 5;
let state = null, view = null, shown = '', all = false, held = false, step = null, myaHas = false;
const open = new Set(), answers = new Map(), said = new Map();

// ---------- small things ----------
// Runs what a button does: it cannot be pressed twice, and what went wrong is said next to it.
async function doing(b, err, f) {
  if (b.disabled) return; const was = b.textContent; b.disabled = true; if (err) err.hidden = true;
  try { await f(t => { b.textContent = t; }); return true; } catch (e) { if (err) { err.textContent = e.message; err.hidden = false; } return false; } finally { b.disabled = false; b.textContent = was; }
}
const errLine = () => { const e = el('p', { className: 'err', hidden: true }); e.setAttribute('role', 'alert'); return e; };
const why = note => (note ?? '').replace(/^종료 코드 (\d+), (\d+)초.*$/s, '실패했어요(종료 코드 $1, $2초).');
const askAi = j => (j.ask ?? '').replaceAll('{item}', '○○').split('\n')[0].trim();
const busy = m => BUSY.includes(m.status) || Boolean(m.now?.working);
const onNow = m => { const d = m?.now?.doing; if (!d) return ''; const n = Math.floor((Date.now() - d.at) / 60_000); return n < 1 ? d.text : `${d.text} · ${n}분째`; }; // what it is on, and for how long

// Line icons. The buttons that carry one are named in words.
const LINES = { shrink: 'M13 6.5H9.5V3M9.7 6.3l3.8-3.8M3 9.5h3.5V13M6.3 9.7l-3.8 3.8', grow: 'M9.5 2.5h4v4M13.3 2.7 9.3 6.7M6.5 13.5h-4v-4M2.7 13.3l4-4', fold: 'M4 9.8 8 5.8l4 4', down: 'M4.5 6.2 8 9.7l3.5-3.5', up: 'M8 13V3.4M3.8 7.4 8 3.2l4.2 4.2', check: 'M3.5 8.5 6.7 11.6 12.6 4.8', wrong: 'M8 3.2v6M8 12.6v.1', close: 'M4 4l8 8M12 4l-8 8' };
const line = name => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), p = document.createElementNS(s.namespaceURI, 'path'); s.setAttribute('viewBox', '0 0 16 16'); s.setAttribute('aria-hidden', 'true'); s.classList.add('line'); p.setAttribute('d', LINES[name]); s.append(p); return s; };

// macOS keeps other apps' data shut until it is switched on in its settings; this opens that page.
const blocked = t => Boolean(t?.includes('‘파일 및 폴더’')), allow = () => btn('설정 열기', () => call('allowChrome'));

// ---------- top strip ----------
function strip() {
  const s = $('strip'); if (moving) return; // not while a name is held in it
  if (view) {
    const on = new Set(view.panes.map(p => p.id)), extra = view.panes.filter(p => !state.machines.some(m => m.id === p.id));
    const chip = (m, busy) => { const b = el('button', { type: 'button', className: `chip ${busy ? 'busy' : ''}`, title: `${on.has(m.id) ? '화면에서 빼기' : '나란히 보기'} · 끌어서 옮기기`, data: { id: m.id }, onclick: () => toggle(m), onpointerdown: e => grab(e, m, 'chip'), onkeydown: e => nudge(e, m) }, m.name); b.setAttribute('aria-pressed', String(on.has(m.id))); return b; };
    const from = btn(view.taking ? '가져오는 중' : '크롬 로그인 가져오기', async () => { view.taking = true; view.said = null; paint(); try { await call('chromeLogin'); } catch (e) { if (view) view.said = { text: e.message, bad: true, login: true }; } if (view) { view.taking = false; paint(); } }, 'main'); from.disabled = Boolean(view.taking);
    const add = el('button', { type: 'button', className: 'addm', title: '기기 더하기', onclick: adding }, '+'); add.setAttribute('aria-label', '기기 더하기');
    const at = s.querySelector('.chips')?.scrollLeft ?? 0, row = el('div', { className: 'chips', onwheel: e => { if (!e.deltaX) row.scrollLeft += e.deltaY; } }, ...extra.map(p => chip(p)), ...state.machines.map(m => chip(m, busy(m))), ...(ready() ? [add] : []));
    s.replaceChildren(row, el('span', { className: 'space' }), ...(!WIN && (view.taking || view.panes.some(p => p.signedOut)) ? [from] : []), ...(ready() ? [...newer(), shrink(), btn('시킨 일', () => back()), btn('설정', () => settings())] : [btn('돌아가기', () => back())])); row.scrollLeft = at;
  } else if (ready()) s.replaceChildren(...(state.machines.some(m => there(state.machines, m.id)) ? [btn(state.machines.length > 1 ? '← 나란히 보기' : '← 화면 보기', () => side(), 'home')] : []), ...newer(), shrink(), btn('설정', () => settings()));
  else s.replaceChildren();
}
const newer = () => (state.update?.next && state.update.told ? [btn(`새 버전 ${state.update.next.version}`, () => settings('update'), 'plain')] : []);
const shrink = () => el('span', { className: 'shrink' }, icon(line('shrink'), '작은 창으로 보기', goSmall));
const goSmall = () => call('small', { ai: asking.ai, text: asking.text, to: [...asking.to] }).catch(e => { if (view) { view.said = { text: e.message, bad: true }; paint(); } });
const ready = () => state?.source && !state.refused && step !== 'machines' && state.machines.length > 0;

// ---------- machines' own screens, side by side ----------
const MOST = 6, asking = { ai: 'grok', text: '', to: new Set() }; // to: the ones picked by their titles; nobody picked means everyone shown
let first = true, cameFrom = false;
// The app starts here, with the machines shown last time, or the first four.
function side({ add = asking.text ? [...asking.to] : [], type = false } = {}) { // words typed for one machine keep it on the screen, or they would go to all
  const live = state.machines.filter(m => there(state.machines, m.id)), kept = live.filter(m => (state.shown ?? []).includes(m.id)), base = kept.length ? kept : live.slice(0, 4), more = live.filter(m => add.includes(m.id) && !base.includes(m)).slice(0, MOST);
  const list = [...base.slice(0, MOST - more.length), ...more]; if (!list.length) return false; show(inOrder(list), { keep: more.length > 0, type }); return true;
}
let then = null; // coming from the small window: what was pressed there
function begin() {
  if (!first || view || sheet.open || !ready()) return false; first = false; const go = then; then = null; if (go?.list) return false; // it was on the list before it opened itself again
  if (go?.show) { const list = go.show.map(id => state.machines.find(m => m.id === id)).filter(Boolean); if (list.length) { show(inOrder(list), { type: Boolean(go.quiet) }); return true; } }
  if (go?.job) { open.add(go.job); all = state.jobs.findIndex(j => j.name === go.job) >= FEW; render(true); const at = document.querySelector(`[data-key="${CSS.escape(`j:${go.job}`)}"]`); at?.focus({ preventScroll: true }); at?.scrollIntoView({ block: 'nearest' }); return true; }
  const at = (state.home || go?.compose) && side({ type: Boolean(go?.settings || go?.compose) }); if (go?.settings) { if (!at) render(true); settings(go.update && 'update'); } return at || Boolean(go?.settings);
}
function adding() { cameFrom = true; step = 'machines'; web = null; back(); }
const typeHere = () => document.querySelector('.ask textarea')?.focus();
async function show(list, { keep = false, type = false } = {}) {
  const had = view?.panes ?? []; for (const id of [...asking.to]) if (!list.some(m => m.id === id)) asking.to.delete(id);
  view = { said: view?.said ?? null, taking: view?.taking ?? false, panes: list.slice(0, MOST).map(m => had.find(p => p.id === m.id) ?? { id: m.id, name: m.name, loading: true }) };
  document.body.classList.add('view'); render(true); if (keep && list.length > 1) state.shown = list.map(m => m.id); await call('open', view.panes.map(p => p.id), { keep, type }).catch(e => { if (view) view.said = { text: e.message, bad: true }; paint(); }); measure(); if (type) typeHere();
}
async function back() { if (view?.panes.some(p => p.id === 'agents')) web = null; view = null; document.body.classList.remove('view'); render(true); await call('back'); }
function toggle(m) {
  const on = view.panes.some(p => p.id === m.id), next = on ? view.panes.filter(p => p.id !== m.id) : inOrder([...view.panes, m]);
  if (!next.length) return back(); if (next.length > MOST) { view.said = { text: `한 번에 ${MOST}대까지 볼 수 있어요. 하나를 빼고 다시 눌러 주세요.` }; return paint(); }
  view.said = null; show(next, { keep: true });
}
const sent = () => { const all = view.panes.filter(p => p.id !== 'agents'), on = all.filter(p => asking.to.has(p.id)); return on.length ? on : all; }; // who gets what is typed below
function pick(p) { asking.to.has(p.id) ? asking.to.delete(p.id) : asking.to.add(p.id); paint(); typeHere(); }
// A machine taken off the list or deleted on Grok leaves the screen too. One opened for a look before adding it was never on the list, so it stays.
const there = (list, id) => { const m = list.find(x => x.id === id); return Boolean(m) && !['GONE', 'EXPIRED', 'ARCHIVED'].includes(m.status); };
function settle(was) {
  if (!view || !was?.machines || !state.machines) return;
  for (const p of view.panes) p.name = state.machines.find(m => m.id === p.id)?.name ?? p.name; // the numbers move up when one goes
  const left = view.panes.filter(p => there(was.machines, p.id) && !there(state.machines, p.id)), stay = view.panes.filter(p => !left.includes(p)); if (!left.length) return;
  if (!stay.length) return back();
  const names = left.map(p => was.machines.find(m => m.id === p.id).name); view.said = { text: `${names.join(', ')} 화면을 닫았어요. 목록에서 빠졌거나 그록에서 더는 쓸 수 없는 기기예요.` }; show(stay);
}
const cols = n => { const w = innerWidth; return n === 1 ? 1 : w < 700 ? (n > 3 ? 2 : 1) : n < 3 ? 2 : n === 3 ? (w < 1200 ? 2 : 3) : n === 4 ? 2 : w < 1000 ? 2 : 3; };
const icon = (sign, name, f) => { const b = el('button', { type: 'button', className: 'icon', title: name, onclick: f }, sign); b.setAttribute('aria-label', name); return b; };
const mark = p => { const b = el('button', { type: 'button', className: 'pick' }); b.setAttribute('aria-label', `${p.name} 골라서 시키기`); return b; };
const fit = w => { if (w) { w.style.height = 'auto'; w.style.height = `${Math.min(w.scrollHeight + 2, 120)}px`; } };
function viewPage() {
  const many = view.panes.length > 1, grid = el('div', { className: 'panes' }, ...view.panes.map(p => { const box = el('section', { className: 'pane', data: { id: p.id } }, el('div', { className: `top ${many ? 'grip' : ''}`, title: many ? '눌러서 고르기 · 끌어서 자리 바꾸기' : '', onclick: many ? e => { if (!e.target.closest('.icon')) pick(p); } : null, onpointerdown: many ? e => grab(e, p, 'pane') : null }, many ? mark(p) : null, el('b', {}, p.name), el('span', { className: 'how' }), icon('↻', '새로 고침', () => call('reload', p.id)), icon('↗', '브라우저에서 열기', () => call('outside', p.id)), many ? icon('✕', '화면에서 빼기', () => toggle(p)) : null), el('div', { className: 'hole', data: { name: p.name } }, el('p', {}, '그록 화면을 열고 있어요.'))); box.setAttribute('aria-label', p.name); return box; }));
  const machines = view.panes.filter(p => p.id !== 'agents'), err = el('p', { className: 'tell', id: 'tell', hidden: true });
  if (!machines.length) return [el('div', { className: 'tell todo', id: 'todo' }), err, grid];
  const what = el('textarea', { rows: 1, data: { key: 'ask' }, value: asking.text, oninput: () => { asking.text = what.value; grow(); } }), grow = () => fit(what); what.setAttribute('aria-label', '시킬 일');
  const ai = el('select', { onchange: () => { asking.ai = ai.value; } }, ...[['grok', 'Grok'], ['claude', 'Claude'], ['codex', 'Codex'], ['command', '터미널 명령']].map(([value, t]) => el('option', { value, selected: value === asking.ai }, t))); ai.setAttribute('aria-label', '누가 할지');
  const send = btn('보내기', async () => {
    if (!asking.text.trim() || send.disabled) return; const to = sent(); send.disabled = true; view.said = null;
    try { await call('runEach', { kind: asking.ai === 'command' ? 'command' : 'ai', ai: asking.ai, what: asking.text, machines: to.map(m => m.id) }); asking.text = what.value = ''; grow(); if (view) view.said = told(to); } catch (e) { if (view) view.said = { text: e.message, bad: true }; }
    send.disabled = false; paint();
  }, 'main');
  what.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send.click(); } };
  const more = btn('자세히', () => { Object.assign(draft, { kind: asking.ai === 'command' ? 'command' : 'ai', what: asking.text }, asking.ai === 'command' ? {} : { ai: asking.ai }); compose(sent().map(p => p.id)); }, 'plain'); more.title = '모델을 고르거나 한 가지 일을 나눠서 시키기';
  return [err, grid, el('div', { className: 'ask' }, ai, what, more, send)];
}
const told = to => ({ text: `${to.map(m => m.name).join(', ')}에 보냈어요.${turns(to.length, state.machines.filter(m => to.some(p => p.id === m.id)))} 답은 ‘시킨 일’에 모여요.` });
// What changes while the screens are up is written into the page as it stands: making it anew would drop what is being typed.
function paint() {
  if (!view) return; strip();
  for (const p of view.panes) { const box = document.querySelector(`.pane[data-id="${CSS.escape(p.id)}"]`); if (!box) continue; box.querySelector('.how').textContent = p.failed ? '열지 못했어요' : p.loading ? '여는 중' : p.signedOut ? '로그인이 필요해요' : onNow(state.machines.find(m => m.id === p.id)); box.querySelector('.hole p').textContent = p.failed ? '화면을 열지 못했어요. 인터넷 연결을 확인하고 새로 고침해 주세요.' : '그록 화면을 열고 있어요.'; }
  const what = document.querySelector('.ask textarea'); if (what) {
    const to = sent(), some = view.panes.length > 1 && to.some(p => asking.to.has(p.id)); what.placeholder = some ? `${to.map(p => p.name).join(', ')}에 시킬 일` : to.length > 1 ? `지금 보이는 ${to.length}대에 똑같이 시킬 일` : `${to[0].name}에 시킬 일`;
    document.querySelector('.ask .main').textContent = to.length > 1 ? `${to.length}대에 보내기` : view.panes.length > 1 ? `${to[0].name}에 보내기` : '보내기';
    for (const p of view.panes) { const box = document.querySelector(`.pane[data-id="${CSS.escape(p.id)}"]`), on = asking.to.has(p.id); box?.classList.toggle('picked', on && view.panes.length > 1); box?.querySelector('.pick')?.setAttribute('aria-pressed', String(on)); }
  }
  const todo = $('todo'), out = view.panes.some(p => p.signedOut); if (todo && todo.dataset.out !== String(out)) { todo.dataset.out = String(out); todo.replaceChildren(...(out ? [el('span', {}, `먼저 그록에 로그인해 주세요.${WIN ? ' 한 번만 하면 돼요.' : ' 크롬에 이미 로그인되어 있다면 오른쪽 위의 ‘크롬 로그인 가져오기’를 누르면 돼요.'}`)]
    : [el('ol', {}, ...['저장소와 기기를 골라 주세요', '모델은 Grok이나 Composer로 바꿔 주세요', `‘${FIRST}’라고 보내 주세요`, '답이 오면 ‘다 켰어요’를 눌러 주세요'].map(t => el('li', {}, t))), copyFirst(), btn('다 켰어요', () => back(), 'main')])); }
  const t = $('tell'), said = view.taking ? { text: 'macOS가 물으면 허용해 주세요.' } : view.said; if (t) { t.hidden = !said; t.className = `tell ${said?.bad ? 'bad' : ''}`; t.setAttribute('role', said?.bad ? 'alert' : 'status'); t.replaceChildren(...(said ? [said.text, ' ', ...(blocked(said.text) ? [allow()] : [])] : [])); }
  measure();
}
function measure() {
  if (!view) return; const grid = document.querySelector('.panes'); if (!grid) return; const n = view.panes.length, c = cols(n); grid.dataset.cols = c; grid.dataset.rest = n % c ? c - (n % c) + 1 : 1;
  call('place', view.panes.filter(p => !p.failed && !moving?.lifted && !sheet.open).map(p => { const r = document.querySelector(`.pane[data-id="${CSS.escape(p.id)}"] .hole`)?.getBoundingClientRect(); return { id: p.id, x: r?.x, y: r?.y, width: r?.width, height: r?.height }; })).catch(() => {});
}
addEventListener('resize', () => { fit(document.querySelector('.ask textarea')); measure(); }); // what is typed may need more lines, or fewer

// ---------- moving machines ----------
// The names at the top and the screens below keep one order. A name can be dragged along the top or down onto a screen, and a screen by its title onto another.
let moving = null;
const inOrder = list => { const at = p => state.machines.findIndex(m => m.id === p.id); return [...list].sort((a, b) => at(a) - at(b)); }; // one not on the list comes first, as its name does
function reorder(ids, panes = view.panes) {
  const at = m => { const i = ids.indexOf(m.id); return i < 0 ? ids.length : i; }; state.machines = [...state.machines].sort((a, b) => at(a) - at(b));
  call('order', ids).catch(e => { if (view) { view.said = { text: e.message, bad: true }; paint(); } }); const next = inOrder(panes);
  if (next.length === view.panes.length && next.every((p, i) => p.id === view.panes[i].id)) paint(); else show(next, { keep: panes !== view.panes });
}
function dropOn(id, target) {
  const ids = state.machines.map(m => m.id), a = ids.indexOf(id), b = ids.indexOf(target); if (id === target || a < 0 || b < 0) return paint();
  if (view.panes.some(p => p.id === id)) { [ids[a], ids[b]] = [ids[b], ids[a]]; return reorder(ids); } // two screens change places
  if (view.panes.length >= MOST) { view.said = { text: `한 번에 ${MOST}대까지 볼 수 있어요. 하나를 빼고 다시 놓아 주세요.` }; return paint(); }
  ids.splice(a, 1); ids.splice(ids.indexOf(target), 0, id); view.said = null; reorder(ids, [...view.panes, state.machines.find(m => m.id === id)]);
}
function nudge(e, m) {
  const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key], ids = state.machines.map(x => x.id), a = ids.indexOf(m.id); if (!e.altKey || !by || a < 0) return; e.preventDefault();
  if (!ids[a + by]) return; [ids[a], ids[a + by]] = [ids[a + by], ids[a]]; reorder(ids); document.querySelector(`.chip[data-id="${CSS.escape(m.id)}"]`)?.focus();
}
function grab(e, m, from) {
  if (e.button !== 0 || e.target.closest('.icon') || !state.machines.some(x => x.id === m.id)) return;
  const x0 = e.clientX, y0 = e.clientY, off = new AbortController(), on = (type, f) => addEventListener(type, f, { capture: true, signal: off.signal }), ghost = el('div', { className: 'ghost', ariaHidden: 'true' }, m.name);
  // The screens are put aside while something is held over them: they are not part of this page, so nothing here could be seen above them.
  const lift = yes => { if (moving.lifted === yes) return; moving.lifted = yes; document.body.classList.toggle('lifted', yes); yes ? document.body.append(ghost) : ghost.remove(); measure(); };
  const end = keep => {
    off.abort(); if (!moving) return; const { lifted, over } = moving, chips = [...document.querySelectorAll('.strip .chip')].map(c => c.dataset.id).filter(id => state.machines.some(x => x.id === id));
    ghost.remove(); document.querySelector('.pane.over')?.classList.remove('over'); document.body.classList.remove('moving', 'lifted'); moving = null; if (!view) return;
    const click = c => { c.stopImmediatePropagation(); c.preventDefault(); }; addEventListener('click', click, { capture: true, once: true }); setTimeout(() => removeEventListener('click', click, { capture: true })); // letting go is not a press
    if (keep && lifted && over) dropOn(m.id, over); else if (keep && !lifted && from === 'chip') reorder(chips); else paint();
  };
  on('pointermove', p => {
    if (!view) return end(false); if (!moving) { if (Math.hypot(p.clientX - x0, p.clientY - y0) < 5) return; moving = { lifted: false, over: null }; document.body.classList.add('moving'); }
    const bar = $('strip').getBoundingClientRect(), row = document.querySelector('.strip .chips'), mine = row.querySelector(`[data-id="${CSS.escape(m.id)}"]`); lift(from === 'pane' || p.clientY > bar.bottom + 8);
    ghost.style.transform = `translate(${p.clientX + 12}px, ${p.clientY + 10}px)`; mine?.classList.add('held');
    const box = moving.lifted ? document.elementFromPoint(p.clientX, p.clientY)?.closest('.pane') : null; moving.over = box?.dataset.id ?? null; for (const b of document.querySelectorAll('.pane')) b.classList.toggle('over', b === box && b.dataset.id !== m.id);
    if (moving.lifted || !mine) return; const r = row.getBoundingClientRect(); if (p.clientX < r.left + 24) row.scrollLeft -= 12; else if (p.clientX > r.right - 24) row.scrollLeft += 12;
    const next = [...row.children].find(c => c !== mine && state.machines.some(x => x.id === c.dataset.id) && c.getBoundingClientRect().left + c.offsetWidth / 2 > p.clientX) ?? row.querySelector('.addm'); if (mine.nextElementSibling !== next) row.insertBefore(mine, next);
  });
  on('pointerup', () => end(true)); on('pointercancel', () => end(false)); on('blur', b => { if (b.target === window) end(false); }); on('keydown', k => { if (k.key === 'Escape' && moving) { k.preventDefault(); k.stopPropagation(); end(false); } });
}

// ---------- first start ----------
const steps = n => el('div', { className: 'step', ariaHidden: 'true' }, ...[1, 2].map(i => el('i', { className: i <= n ? 'on' : '' })));
// What to do, one thing after another. Each step: a heading, what it means, and what to press or fill in there.
const guide = (...list) => el('ol', { className: 'guide' }, ...list.map(([title, text, ...more]) => el('li', {}, el('b', {}, title), el('p', {}, text), ...more)));
const help = (...list) => el('details', { className: 'help' }, el('summary', {}, '잘 안 될 때'), el('dl', {}, ...list.flatMap(([q, a]) => [el('dt', {}, q), el('dd', {}, a)])));
const FIRST = 'uname -a만 실행해 줘', copyFirst = () => { const b = btn('문장 복사', async () => { await navigator.clipboard.writeText(FIRST); b.textContent = '복사했어요'; setTimeout(() => { b.textContent = '문장 복사'; }, 1500); }); return b; };
function keyPage() {
  const err = errLine(), input = el('input', { type: 'password', autocomplete: 'off', spellcheck: false, placeholder: 'Grok Build 키' }); input.setAttribute('aria-label', 'Grok Build 키');
  const go = btn('다음', () => doing(go, err, async t => { t('확인하는 중'); const v = input.value; await call('setKey', v); input.value = ''; }), 'main');
  input.onkeydown = e => { if (e.key === 'Enter') go.click(); };
  const merr = errLine(), mya = btn('이 키 쓰기', () => doing(mya, merr, async t => { t('확인하는 중'); await call('useMya'); }), 'main');
  return el('div', { className: 'start' }, steps(1), el('h1', {}, state.refused ? '키를 다시 넣어 주세요' : 'Grok 키를 넣어 주세요'),
    el('p', { className: 'lead' }, state.refused ? '지금 키로는 그록에 연결할 수 없어요. 키가 지워졌거나 바뀐 것 같아요.' : state.broken ? '저장된 키를 읽지 못했어요. 한 번만 다시 넣어 주세요.' : `그록 구독으로 쓰는 키예요. ${WIN ? '이 PC에 암호화해서' : '이 Mac의 키체인에 안전하게'} 보관하고, 화면에 다시 보여 주지 않아요.`),
    myaHas ? el('section', { className: 'panel' }, el('h3', {}, 'Mya에 저장해 둔 키가 있어요'), el('p', {}, '키 값은 Mya 밖으로 나오지 않아요. 이 앱도 볼 수 없어요.'), el('div', { className: 'row' }, mya), merr) : null,
    el('section', { className: 'panel' }, el('h3', {}, myaHas ? '다른 키 넣기' : '키 만들기'), guide(
      ['Grok Premium 이상을 구독해 주세요', '클라우드 기기는 Premium부터 쓸 수 있어요. 무료나 가장 저렴한 Plus로는 쓸 수 없어요. 이미 구독 중이라면 넘어가세요.', el('div', { className: 'row' }, btn('그록 요금제 보기 ↗', () => call('link', 'plans')))],
      ['그록에 로그인해 주세요', '아래 버튼을 누르면 브라우저에서 키 만드는 페이지가 열려요. Grok을 구독 중인 계정으로 로그인하면 돼요.', el('div', { className: 'row' }, btn('키 만드는 페이지 열기 ↗', () => call('link', 'key')))],
      ['‘Grok Build key’를 만들어 주세요', '‘Create API key’ 옆의 ▾를 누르고 ‘Grok Build key’를 고르세요. ‘Create API key’를 바로 눌러서 만든 키는 여기서 쓸 수 없어요.'],
      ['키를 복사해서 여기에 붙여넣어 주세요', '‘다음’을 누르면 그록에 잘 연결되는지 확인하고 저장해요.', el('div', { className: 'row' }, el('div', { className: 'grow' }, input), go), err])),
    help(['‘Grok Build key’가 안 보여요', '버튼 옆의 작은 ▾를 눌러 보세요. 그래도 없으면 구독 중인 계정으로 로그인했는지 확인해 주세요.'], ['키가 맞지 않다고 나와요', '복사할 때 앞뒤가 잘리지 않았는지, ‘Grok Build key’로 만든 키가 맞는지 확인해 주세요.'], ['키를 잃어버렸어요', '같은 페이지에서 새로 만들면 돼요. 안 쓰는 키는 거기서 지워 주세요.']));
}
// What Grok gives, measured on its machines in December 2026 (it does not publish the sizes). The pictures are their real desktops.
const OS = [['mac', 'macOS', 'iPhone과 Mac 앱', '6코어, 메모리 10GB', '디스크 105GB'], ['linux', 'Ubuntu', '웹과 서버 개발', '4코어, 메모리 16GB', '디스크 254GB'], ['windows', 'Windows', 'Windows 앱', '4코어, 메모리 16GB', '디스크 256GB']];
const osList = () => el('div', {}, el('ul', { className: 'os' }, ...OS.map(([k, name, use, ...size]) => el('li', {}, el('img', { src: `/os-${k}.webp`, alt: `${name} 기기의 바탕화면`, width: 480, height: 300 }), el('b', {}, name), el('span', {}, use), ...size.map(x => el('small', {}, x))))), el('p', {}, '저희가 직접 재 본 값이라 나중에 달라질 수 있어요. Mac은 한 대를 최대 7일까지 쓸 수 있어요.'));
let web = null;
function machinesPage() {
  const err = errLine(), list = el('ul', { className: 'list' }), picked = new Map();
  const save = btn('이 기기 쓰기', () => doing(save, err, async () => {
    const chosen = [...picked].filter(([, p]) => p.box.checked).map(([id, p]) => ({ id, label: p.kind.value, kind: p.kind })); if (!chosen.length) throw new Error('쓸 기기를 하나 이상 골라 주세요.');
    const none = chosen.find(m => !m.label); if (none) { none.kind.focus(); throw new Error('고른 기기가 macOS인지 Linux인지 Windows인지 골라 주세요.'); }
    first = false; await call('choose', chosen.map(({ id, label }) => ({ id, label }))); step = null; web = null; cameFrom = false; if (!state.home || !side({ add: chosen.map(m => m.id) })) render(true);
  }), 'main');
  const look = async () => { web = null; draw(); try { web = await call('web'); } catch (e) { web = { error: e.message }; } draw(); };
  const again = btn('다시 찾기', look), drop = btn('그록에서 지우기', () => doing(drop, err, async () => {
    const r = await call('erase', [...picked].filter(([, p]) => p.box.checked).map(([id]) => id)); if (!r) return; await look(); if (r.left) throw new Error(r.left);
  }), 'bad last');
  function draw() {
    err.hidden = true; picked.clear();
    if (!web) { title.textContent ||= state.machines.length ? '기기 더하기' : '쓸 기기를 골라 주세요'; list.replaceChildren(el('li', {}, '켜 둔 기기를 찾고 있어요.')); save.hidden = drop.hidden = true; return; }
    const none = !web.error && !web.some(m => !m.saved); if ((found.previousElementSibling === fresh) !== none) none ? found.before(fresh) : found.after(fresh); // what to do next comes first
    const first = none && !state.machines.length; title.textContent = state.machines.length ? '기기 더하기' : first ? '첫 기기를 켜 볼까요?' : '쓸 기기를 골라 주세요'; lead.textContent = first ? `시킨 일은 이 ${WIN ? 'PC가' : 'Mac이'} 아니라 그록 클라우드에 있는 기기에서 해요. 처음 한 대는 그록 화면에서 켜면 돼요.` : '시킨 일은 고른 기기의 대화에 이어져요. 하던 일이 있는 기기는 빼 주세요. 오른쪽에서는 기기 종류를 골라 주세요. 부를 이름은 나중에 바꿀 수 있어요.';
    const free = web.error ? [] : web.filter(m => !m.saved); save.hidden = drop.hidden = !free.length;
    if (web.error) return list.replaceChildren(el('li', {}, `찾지 못했어요. ${web.error}`));
    list.replaceChildren(...(free.length ? free.map(m => {
      const box = el('input', { type: 'checkbox', checked: free.length === 1 }), kind = el('select', {}, ...[['', '종류 고르기'], ['mac', 'macOS'], ['linux', 'Linux'], ['windows', 'Windows']].map(([value, t]) => el('option', { value, disabled: !value, hidden: !value, selected: value === (m.kind ?? '') }, t))); kind.setAttribute('aria-label', `${m.name || '기기'}의 종류`); picked.set(m.id, { box, kind });
      return el('li', {}, el('label', {}, box, el('span', {}, m.name || '이름 없는 기기', el('small', {}, `${ago(Date.parse(m.created))}에 켬 · ${m.id.slice(3, 11)}`))), kind, btn('보기', () => show([{ id: m.id, name: m.name || '기기' }]), 'plain'));
    }) : [el('li', {}, state.machines.length ? '새로 켠 기기가 없어요.' : '아직 켜 둔 기기가 없어요. 위 순서대로 켠 다음 ‘다시 찾기’를 눌러 주세요.')]));
  }
  const found = el('section', { className: 'panel' }, list, el('div', { className: 'row' }, save, again, state.machines.length ? btn('취소', () => { step = null; web = null; const to = cameFrom; cameFrom = false; if (!to || !side()) render(true); }, 'plain') : null, drop), err);
  const fresh = el('section', { className: 'panel' }, el('h3', {}, '새 기기 켜기'), guide(
    ['그록 화면을 열어 주세요', `이 앱 안에서 열려요. 키와는 별도로 그록 로그인이 한 번 필요해요.${WIN ? '' : ' 크롬에 이미 로그인되어 있다면 ‘크롬 로그인 가져오기’로 그대로 옮겨 올 수 있어요.'}`, el('div', { className: 'row' }, btn('그록 화면 열기', () => show([{ id: 'agents', name: '새 기기 켜기' }])))],
    ['저장소와 기기를 골라 주세요', '저장소가 안 보이면 그 화면에서 GitHub를 연결해 주세요. 기기는 하려는 일에 맞춰 고르면 돼요.', osList()],
    ['모델은 Grok이나 Composer로 바꿔 주세요', '이 두 모델은 구독에 포함돼 있어요. 다른 회사 모델을 고르면 요금이 따로 나가요.'],
    [`‘${FIRST}’라고 보내 주세요`, '짧은 답이 오면 기기가 켜진 거예요. 몇 분 걸릴 수 있어요. 더 필요하면 같은 방법으로 한 대씩 추가하세요. 최대 8대까지 동시에 일을 시킬 수 있고, 그중 Mac은 3대, Windows는 2대까지예요.', el('div', { className: 'row' }, copyFirst())]));
  const title = el('h1'), lead = el('p', { className: 'lead' }), root = el('div', { className: 'start' }, state.machines.length ? null : steps(2), title, lead, found, fresh);
  if (web) draw(); else look();
  return root;
}

// ---------- machines and jobs ----------
function machineCard(m) {
  const on = busy(m), [text, cls] = on ? ['일하는 중', 'busy'] : STATE[m.status] ?? [m.status ?? '확인 안 됨', ''], screen = el('div', { className: 'screen' }), caret = () => el('span', { className: 'caret' }), now = onNow(m);
  if (m.now) screen.append(...[el('p', { className: 'asked' }, m.now.of > 1 ? `${m.now.of}개 중 ${m.now.piece}번째` : '맡은 일'), el('p', { className: `said ${now ? 'short' : ''}` }, m.now.item ?? (askAi(state.jobs.find(j => j.name === m.now.job) ?? {}) || '맡은 일을 하고 있어요'), now ? null : caret()), now ? el('p', { className: 'step' }, el('span', {}, now), caret()) : null].filter(Boolean));
  else if (on) screen.append(el('p', { className: 'said' }, '그록 화면에서 시킨 일을 하고 있어요', caret()));
  else if (m.last) screen.append(el('p', { className: 'asked' }, el('span', {}, m.last.item ?? (askAi(state.jobs.find(j => j.name === m.last.job) ?? {}) || m.last.job)), el('time', {}, ago(m.last.at))), el('p', { className: `said ${m.last.wrong ? 'wrong' : ''}` }, (m.last.wrong ? why(m.last.text) : bare(m.last.text)) || '답 없이 끝났어요.'));
  else screen.append(el('p', { className: 'said none' }, '아직 시킨 일이 없어요.'));
  const names = m.can.filter(c => c.ok).map(c => AI[c.ai] ?? c.ai), need = m.can.filter(c => !c.ok).map(c => AI[c.ai] ?? c.ai);
  const card = el('button', { type: 'button', className: `card ${cls}`, data: { key: `m:${m.id}` }, onclick: () => show([m]) }, screen, el('div', { className: 'foot' }, el('span', { className: 'name' }, m.name), el('span', { className: 'go' }, '열기')), el('div', { className: 'state' }, text),
    el('div', { className: 'can' }, names.length ? `${names.join(', ')} 사용 가능` : ' ', ...(need.length ? [names.length ? ' · ' : '', el('span', { className: 'need' }, `${need.join(', ')} 로그인 안 됨`)] : [])));
  card.setAttribute('aria-label', `${m.name}, ${now || text}. 화면 열기`);
  const dots = el('button', { type: 'button', className: 'dots', title: '이름 바꾸기·빼기·지우기', onclick: () => machineSheet(m) }, '···'); dots.setAttribute('aria-label', `${m.name} 이름 바꾸기·빼기·지우기`);
  const give = cls === 'off' ? null : btn('일 시키기', () => show([m], { type: true }), 'give'); give?.setAttribute('aria-label', `${m.name}에 일 시키기`);
  return el('li', {}, card, give, dots);
}
function sum(j) {
  const n = (...s) => j.pieces.filter(p => s.includes(p.status)).length, of = j.pieces.length, done = n('done'), bad = n('failed', 'lost');
  if (done === of) return ['끝남', '']; if (of === 1 && !bad) return [PIECE[j.pieces[0].status], n('running', 'pending') ? 'run' : '']; if (n('running', 'pending')) return [`${of}개 중 ${done}개 끝남`, 'run'];
  return bad ? [bad === of ? '실패' : `${bad}개 실패`, 'bad'] : [`${n('cancelled')}개 취소됨`, ''];
}
const stepOf = (j, i) => onNow(state.machines.find(m => m.id === j.pieces[i].machine && m.now?.job === j.name && m.now.piece === i + 1));
function pieceRow(j, p, i, got) {
  const m = state.machines.find(x => x.id === p.machine), bad = ['failed', 'lost'].includes(p.status), text = got?.text;
  const copy = text ? btn('복사', async () => { await navigator.clipboard.writeText(text); copy.textContent = '복사했어요'; setTimeout(() => { copy.textContent = '복사'; }, 1500); }, 'plain') : null;
  return el('li', {}, el('div', { className: 'head' }, el('b', {}, p.item ?? (j.pieces.length > 1 ? `${i + 1}번째` : '답')), el('span', {}, m?.name ?? ''), p.status === 'done' ? null : el('span', { className: bad ? 'bad' : p.status === 'running' ? 'run' : '' }, (p.status === 'running' && stepOf(j, i)) || (PIECE[p.status] ?? p.status)), copy),
    bad && p.note ? el('div', { className: 'answer wrong' }, why(p.note)) : null, text ? el('div', { className: `answer ${got.kind === 'log' ? 'log' : 'md'}`, tabIndex: 0 }, got.kind === 'log' ? text : markdown(text)) : null,
    got?.cut ? el('p', { className: 'part' }, `${got.kind === 'log' ? '기록 끝부분만' : '앞부분만'} 보여요. 전체는 ‘받은 파일 보기’에 있어요.`) : null, p.missing ? el('p', { className: 'part' }, `받지 못한 파일: ${p.missing.join(', ')}`) : null);
}
function jobRow(j) {
  const [text, cls] = sum(j), key = `${j.name}@${j.at}`, box = el('ul', { className: 'pieces' }), unfinished = j.pieces.some(p => ['running', 'pending'].includes(p.status)), err = errLine(), failed = j.pieces.some(p => ['failed', 'lost', 'cancelled'].includes(p.status));
  if (said.get(j.name)) { err.textContent = said.get(j.name); err.hidden = false; }
  const act = (label, op, more = '') => { const b = btn(label, async () => { said.delete(j.name); await doing(b, err, () => call(op, j.name)); if (!err.hidden) said.set(j.name, err.textContent); }, more); return b; };
  const fill = () => box.replaceChildren(...j.pieces.map((p, i) => pieceRow(j, p, i, answers.get(key)?.[i])));
  const more = async () => { fill(); if (answers.has(key)) return; try { answers.set(key, await call('answers', j.name)); fill(); } catch {} };
  const stuck = unfinished && !j.working, ai = [j.ai ? AI[j.ai] ?? j.ai : '명령', j.model, j.pieces.length > 1 ? `${j.pieces.length}개로 나눔` : state.machines.find(m => m.id === j.pieces[0]?.machine)?.name].filter(Boolean).join(' · ');
  const top = el('summary', { data: { key: `j:${j.name}` } }, el('span', { className: 'title' }, askAi(j) || j.name), el('span', { className: `how ${cls}` }, (j.pieces.length === 1 && j.pieces[0].status === 'running' && stepOf(j, 0)) || `${text} · ${ago(j.at)}`), el('span', { className: 'what' }, ai), cls === 'run' && j.pieces.length > 1 ? el('span', { className: 'bar', ariaHidden: 'true' }, ...j.pieces.map(p => el('i', { className: p.status }))) : null);
  const stop = stuck ? el('div', { className: 'stop' }, j.next ? `그록에 다시 연결되면 알아서 이어받아요. 기기는 하던 일을 계속해요.${j.wrong ? ` (${j.wrong})` : ''}` : j.mine ? `답을 받다가 멈췄어요. 기기는 하던 일을 계속해요.${j.wrong ? ` (${j.wrong})` : ''}` : '터미널에서 시킨 일이에요. 같은 명령을 다시 실행하면 이어서 해요.') : null;
  const d = el('details', { open: open.has(j.name) }, top, stop, box, el('div', { className: 'acts' }, stuck && j.mine ? act(j.next ? '지금 이어서 받기' : '이어서 받기', 'resume', 'main') : null, unfinished && j.mine ? act('멈추기', 'cancel') : null, !unfinished && failed && j.mine ? act('못 한 것만 다시', 'retry', 'main') : null, act('받은 파일 보기', 'reveal'), unfinished && j.working ? null : act('기록 지우기', 'trash', 'bad')), err);
  err.className = 'stop';
  d.addEventListener('toggle', () => { if (d.open) { open.add(j.name); more(); } else open.delete(j.name); });
  if (d.open) more();
  return el('li', {}, stop ? [d, stop.cloneNode(true)] : [d]);
}
function listPage() {
  const total = state.machines.length, on = state.machines.filter(busy).length, jobs = state.jobs;
  const lead = on ? (on === total ? (total === 1 ? '일하고 있어요.' : `${total}대 모두 일하고 있어요.`) : `${total}대 중 ${on}대가 일하고 있어요.`) : total === 1 ? '지금은 쉬고 있어요.' : `${total}대 모두 쉬고 있어요.`;
  const more = btn(all ? '최근 것만 보기' : `지난 일 ${jobs.length - FEW}개 더 보기`, () => { all = !all; render(true); }, 'more');
  const machines = [el('h2', {}, '그록 기기'), el('ul', { className: 'machines' }, ...state.machines.map(machineCard), el('li', {}, el('button', { type: 'button', className: 'card add', onclick: () => { cameFrom = false; step = 'machines'; render(true); } }, el('span', { className: 'plus', ariaHidden: 'true' }, '+'), el('b', {}, '기기 더하기'), el('span', {}, '켜 둔 기기를 고르거나 새로 켜요'))))];
  return [el('div', { className: 'head1' }, el('div', {}, el('h1', {}, '시킨 일과 답'), el('p', { className: 'lead' }, lead))), state.error ? el('p', { className: 'note' }, state.error) : null, el('ul', { className: 'jobs' }, ...(jobs.length ? jobs.slice(0, all ? undefined : FEW).map(jobRow) : [el('li', { className: 'empty' }, el('p', {}, '아직 시킨 일이 없어요. 이런 일부터 시켜 보세요. 누른 다음 고쳐서 보낼 수 있어요.'), el('div', { className: 'row' }, ...['이 저장소가 뭐 하는 건지 설명해 줘', '버그 찾아 줘. 코드는 고치지 마', '테스트 돌리고 실패한 거 정리해 줘'].map(t => btn(t, () => { asking.ai = 'grok'; asking.text = t; side({ type: true }); }))))])), jobs.length > FEW ? more : null, ...machines];
}

// ---------- sheets ----------
function openSheet(title, ...kids) { sheet.replaceChildren(el('div', { className: 'sheet' }, el('h2', { id: 'sheet-title' }, title), ...kids)); if (!sheet.open) sheet.showModal(); cover(); }
// A machine's screen lies above this page, so the screens are put aside while a sheet is open.
function cover() { document.body.classList.toggle('lifted', Boolean(view) && sheet.open); if (!view) return; const w = document.querySelector('.ask textarea'); if (w && w.value !== asking.text) { w.value = asking.text; fit(w); } measure(); }
sheet.addEventListener('close', cover);
const seg = (options, value, onpick) => { const box = el('div', { className: 'seg' }); const draw = v => box.replaceChildren(...options.map(([k, label]) => { const b = el('button', { type: 'button', onclick: () => { draw(k); onpick(k); } }, label); b.setAttribute('aria-pressed', String(k === v)); return b; })); draw(value); return box; };
const field = (name, body, note) => el('div', { className: 'field' }, el('span', { className: 'name' }, name), body, note ? el('small', {}, note) : null);
const draft = { kind: 'ai', what: '', items: '', ai: 'grok', model: '', shards: 2, split: false, machines: null, paid: false }; // machines: null until the person picks; split: one job cut up over the machines, only when asked for
// How many of these can work at the same moment: the person's limit, and fewer Macs and Windows machines.
function atOnce(on) {
  if (!state.limit) return on.length; const by = {}; for (const m of on) by[m.kind] = (by[m.kind] ?? 0) + 1;
  return Math.min(state.limit.atOnce, Object.entries(by).reduce((n, [k, v]) => n + Math.min(v, state.limit.each[k] ?? v), 0));
}
const turns = (n, on) => (atOnce(on) < n ? ` 한 번에 ${atOnce(on)}대씩 일하고, 나머지는 차례를 기다려요.` : '');
function compose(on) {
  draft.machines = on ? new Set([].concat(on)) : draft.what ? draft.machines : null;
  const err = errLine(), body = el('div'), say = el('span', { className: 'say' }), bad = m => (draft.kind === 'ai' ? m.can.some(c => c.ai === draft.ai && !c.ok) : false), off = m => ['GONE', 'EXPIRED', 'ARCHIVED', 'ERROR'].includes(m.status);
  const lines = () => new Set(draft.items.split('\n').map(l => l.trim()).filter(Boolean)).size, usable = () => state.machines.filter(m => !bad(m) && !off(m));
  let auto = new Set(); const chosen = () => usable().filter(m => (draft.machines ?? auto).has(m.id)); // before a pick: one that is free, or all when the job is cut up
  const go = btn('시작', () => doing(go, err, async t => {
    t('보내는 중'); const on = chosen().map(m => m.id), names = draft.split ? [await call('run', { ...draft, machines: on })] : await call('runEach', { ...draft, items: '', shards: 1, machines: on });
    Object.assign(draft, { what: '', items: '', paid: false, split: false, machines: null }); open.clear(); for (const n of names) open.add(n); if (view) { asking.text = ''; view.said = told(state.machines.filter(m => on.includes(m.id))); } sheet.close(); cover(); paint();
  }), 'main big');
  function count() {
    const n = !draft.split ? 1 : draft.kind === 'command' ? Number(draft.shards) || 0 : lines(), on = chosen(), k = Math.min(n, on.length);
    say.textContent = !usable().length ? `${AI[draft.ai]}로 일할 수 있는 기기가 없어요.` : !on.length ? '일할 기기를 골라 주세요.' : !n ? '나눌 목록을 한 줄에 하나씩 적어 주세요.' : n > 1 ? `${n}개로 나눠서 ${k}대가 해요.${turns(k, on)}` : on.length === 1 || draft.split ? `${on[0].name}에서 해요.` : `${on.length}대가 같은 일을 각각 해요.${turns(on.length, on)}`;
    go.disabled = !on.length || !n;
  }
  function draw() {
    const free = usable(), one = free.find(m => !busy(m)) ?? free[0]; auto = new Set((draft.split ? free : one ? [one] : []).map(m => m.id));
    const what = el('textarea', { value: draft.what, rows: 4, placeholder: draft.kind === 'command' ? `예: npm ci && ${draft.split ? 'npx vitest run --shard={i}/{n}' : 'npm test'}` : '예: 이 저장소의 로그인 코드에서 버그 찾아 줘. 코드는 고치지 마.', oninput: () => { draft.what = what.value; if (view) asking.text = what.value; } }); what.setAttribute('aria-label', '시킬 일');
    const items = el('textarea', { value: draft.items, rows: 3, placeholder: 'src/login.ts\nsrc/pay.ts\nsrc/cart.ts', oninput: () => { draft.items = items.value; count(); } }); items.setAttribute('aria-label', '나눌 목록');
    const shards = el('input', { type: 'number', min: 1, max: 200, value: draft.shards, oninput: () => { draft.shards = shards.value; count(); } }); shards.setAttribute('aria-label', '나눌 개수');
    const paid = el('input', { type: 'checkbox', checked: draft.paid, onchange: () => { draft.paid = paid.checked; } });
    const model = el('select', { onchange: () => { draft.model = model.value; } }, ...[['', '기본 모델'], ['opus', 'Opus'], ['sonnet', 'Sonnet'], ['haiku', 'Haiku'], ['fable', 'Fable']].map(([v, t]) => el('option', { value: v, selected: v === draft.model }, t))); model.setAttribute('aria-label', 'Claude 모델');
    const chips = el('div', { className: 'chips' }, ...state.machines.map(m => {
      const no = bad(m) || off(m), b = el('button', { type: 'button', disabled: no, data: { m: m.id }, onclick: () => { const s = new Set(draft.machines || draft.split ? chosen().map(x => x.id) : []); s.has(m.id) ? s.delete(m.id) : s.add(m.id); draft.machines = s; for (const c of chips.children) c.setAttribute('aria-pressed', String(s.has(c.dataset.m))); count(); } }, m.name, el('small', {}, no ? (bad(m) ? `${AI[draft.ai]} 로그인 안 됨` : STATE[m.status][0]) : busy(m) ? '일하는 중' : '쉬는 중'));
      b.setAttribute('aria-pressed', String(chosen().includes(m))); return b;
    }));
    const ai = draft.kind === 'ai', split = el('details', { className: 'help split', open: draft.split, ontoggle: () => { if (split.open === draft.split) return; draft.split = split.open; draw(); body.querySelector(draft.split ? '.split textarea, .split input' : 'textarea').focus(); } }, el('summary', {}, '한 가지 일을 여러 대에 나누기'),
      ai ? field('나눌 목록', items, '한 줄에 하나씩 적으면 기기들이 한 줄씩 맡아요. 시킬 일에 {item}이라고 쓰면 그 자리에 들어가요.') : field('몇 개로 나눌까요', shards, '명령에서 {i}는 몇 번째인지, {n}은 전체 개수로 바뀌어요.'));
    body.replaceChildren(...[seg([['ai', 'AI에게 시키기'], ['command', '명령 실행하기']], draft.kind, k => { draft.kind = k; draw(); }), field(ai ? '시킬 일' : '명령', what), field('일할 기기', chips, state.machines.length > 1 && !draft.split ? '여러 대를 고르면 같은 일을 각각 해요.' : null),
      ai ? field('일할 AI', el('div', {}, seg([['grok', 'Grok'], ['claude', 'Claude'], ['codex', 'Codex'], ['gemini', 'Gemini']], draft.ai, k => { draft.ai = k; draw(); }), draft.ai === 'claude' ? el('div', { className: 'row' }, model) : null),
        { grok: '그록 구독에 포함돼 있어요. 따로 로그인하지 않아도 돼요.', claude: '기기에 Claude 로그인이 필요해요. 설정에서 할 수 있고, 쓰고 있는 Claude 구독으로 일해요.', codex: '먼저 기기의 터미널에서 codex login --device-auth로 로그인해 주세요.', gemini: 'Gemini API 키가 필요해요. 설정에서 넣을 수 있고, 쓴 만큼 요금이 나가요.' }[draft.ai]) : null,
      ai && draft.ai === 'gemini' ? el('label', { className: 'row field' }, paid, '쓴 만큼 요금이 나간다는 걸 확인했어요.') : null, state.machines.length > 1 ? split : null, el('div', { className: 'foot-bar' }, err, el('div', { className: 'end' }, say, btn('닫기', () => sheet.close(), 'plain'), go))].filter(Boolean)); // Escape closes it too, and what was typed stays for the next time
    count(); what.focus();
  }
  draw(); openSheet('일 시키기', body); body.querySelector('textarea').focus();
}
function machineSheet(m) {
  const err = errLine(), name = el('input', { type: 'text', value: m.name.replace(/ \d+$/, ''), maxLength: 20, spellcheck: false }); name.setAttribute('aria-label', '이름');
  const save = btn('이름 바꾸기', () => doing(save, err, async () => { await call('rename', m.id, name.value.trim()); sheet.close(); }), 'main'), drop = btn('목록에서 빼기', () => doing(drop, err, async () => { await call('remove', m.id); sheet.close(); })), erase = btn('그록에서 지우기', () => doing(erase, err, async () => { const r = await call('erase', [m.id]); if (r?.left) throw new Error(r.left); if (r) sheet.close(); }), 'bad');
  openSheet(m.name, field('부를 이름', el('div', { className: 'row' }, el('div', { className: 'grow' }, name), save), '영어 소문자, 숫자, 하이픈으로 20자까지 쓸 수 있어요. 같은 이름이 여러 개면 번호가 붙어요.'), err, el('div', { className: 'end' }, el('span', { className: 'say' }, '목록에서 빼도 그록에는 남아요. 그록에서 지우면 되돌릴 수 없어요.'), drop, erase, btn('닫기', () => sheet.close(), 'plain')));
}
function settings(at) {
  const KEY = { app: WIN ? '이 PC에 암호화해서 보관한 키를 쓰고 있어요.' : '이 Mac의 키체인에 보관한 키를 쓰고 있어요.', mya: 'Mya에 저장한 키를 쓰고 있어요. 이 앱은 키 값을 볼 수 없어요.', file: '터미널에서 grok-fleet setup으로 넣은 키를 쓰고 있어요.' };
  const kerr = errLine(), change = btn('다른 키로 바꾸기', () => doing(change, kerr, async () => { await call('forgetKey'); if (!state.source) sheet.close(); }));
  const secret = (ai, label, note, extra) => {
    const err = errLine(), fine = el('p', { className: 'fine', hidden: true }), input = el('input', { type: 'password', autocomplete: 'off', placeholder: label }), done = r => { input.value = ''; fine.textContent = `넣었어요(${r.length}자). 새로 켜는 기기부터 쓸 수 있어요.`; fine.hidden = false; }; input.setAttribute('aria-label', label);
    const put = btn('넣기', () => doing(put, err, async t => { fine.hidden = true; t('넣는 중'); const v = input.value; done(await call('secret', ai, v)); }));
    return el('section', { className: 'panel' }, el('h3', {}, AI[ai]), el('p', {}, note), extra?.(err, fine, done), el('div', { className: 'row' }, el('div', { className: 'grow' }, input), put), fine, err);
  };
  const werr = errLine(), wfine = el('p', { className: 'fine', hidden: true }), tell = t => { wfine.textContent = t; wfine.hidden = false; };
  const take = btn('크롬 로그인 가져오기', () => doing(take, werr, async t => { wfine.hidden = true; t('macOS가 물으면 허용해 주세요'); await call('chromeLogin'); tell('가져왔어요. 이제 기기를 누르면 로그인된 화면이 열려요.'); }).then(() => { if (!werr.hidden && blocked(werr.textContent)) werr.append(' ', allow()); }), 'main'), leave = btn('이 앱에서 로그아웃', () => doing(leave, werr, async () => { wfine.hidden = true; await call('webLogout'); tell(WIN ? '로그아웃했어요.' : '로그아웃했어요. 크롬 로그인은 그대로예요.'); }));
  openSheet('설정', el('section', { className: 'panel' }, el('h3', {}, 'Grok 키'), el('p', {}, KEY[state.source] ?? ''), el('div', { className: 'row' }, change), kerr),
    el('section', { className: 'panel' }, el('h3', {}, '그록 화면 로그인'), el('p', {}, `기기를 눌렀을 때 나오는 그록 화면의 로그인이에요. ${WIN ? '기기를 열고 그 화면에서 한 번 로그인하면 계속 유지돼요.' : '크롬에서 그록 로그인만 가져오고, 다른 사이트 로그인은 읽지 않아요. macOS가 물어보면 ‘허용’을 눌러 주세요.'}`), el('div', { className: 'row' }, WIN ? null : take, leave), wfine, werr),
    headlessPanel(), limitPanel(), joinPanel(), secret('claude', '이미 받은 토큰 붙여넣기', `${WIN ? '버튼을 누르면 명령 창이 열려요. 브라우저에서 로그인하고, 명령 창에 나온 토큰을 복사해서 아래에 붙여넣어 주세요.' : '브라우저에서 로그인하고 허용을 누르면 토큰이 알아서 들어가요.'} 그록 계정의 Secrets에 보관되고, 이미 켜 둔 기기에는 적용되지 않아요.`, (err, fine, done) => {
      const go = btn('Claude 로그인', async () => { fine.hidden = true; quit.hidden = false; await doing(go, err, async t => { t('브라우저에서 로그인해 주세요'); const r = await call('login'); if (r) done(r); else { fine.textContent = '명령 창을 열었어요. 나온 토큰을 아래에 붙여넣어 주세요.'; fine.hidden = false; } }); quit.hidden = true; if (err.textContent === 'NO_CLAUDE') { err.textContent = `이 ${PC}에 Claude Code가 없어요. 먼저 설치해 주세요. `; err.append(btn('설치 안내 ↗', () => call('link', 'claude'), 'plain')); } }, 'main');
      const quit = btn('취소', () => call('stopLogin'), 'plain'); quit.hidden = true; return el('div', { className: 'row' }, go, quit);
    }), secret('gemini', 'Gemini API 키', '쓴 만큼 요금이 나가는 키예요. 그록 계정의 Secrets에 보관돼요.'),
    el('section', { className: 'panel' }, el('h3', {}, 'Codex'), el('p', {}, '기기마다 로그인해야 해요. 기기 화면의 터미널에서 codex login --device-auth를 실행해 주세요.')), updatePanel(), el('div', { className: 'end' }, el('span', { className: 'say' }), btn('닫기', () => sheet.close(), 'main')));
  if (at) $(at)?.scrollIntoView({ block: 'center' });
  const met = () => { const p = $('update'); if (!sheet.open || !state.update?.did || !p || p.getBoundingClientRect().top > sheet.getBoundingClientRect().bottom - 60) return; state.update.did = null; call('updateSeen').catch(() => {}); }; sheet.onscroll = met; met(); // the panel is far down: it counts when it was on the screen
}

// On a Mac the app can run without a window. What the switch says follows the menu bar icon, where it can be turned off too.
let drawHeadless = null;
function headlessPanel() {
  if (state.headless === undefined) return ''; const err = errLine();
  const on = el('input', { type: 'checkbox', className: 'switch', onchange: async () => { err.hidden = true; on.disabled = true; try { await call('headless', on.checked); state.headless = on.checked; } catch (e) { on.checked = !on.checked; err.textContent = e.message; err.hidden = false; } on.disabled = false; } }), draw = () => { on.checked = state.headless; }; on.setAttribute('role', 'switch'); on.setAttribute('aria-label', '창 없이 실행');
  drawHeadless = () => { if (on.isConnected && !on.disabled) draw(); }; draw();
  return el('section', { className: 'panel' }, el('div', { className: 'row flip' }, el('h3', {}, '창 없이 실행'), on), el('p', {}, '창을 닫으면 Dock에서도 사라지고 메뉴 막대에만 남아요. 다음에 켤 때도 창이 열리지 않아요. 창은 메뉴 막대 아이콘에서 열 수 있어요.'), err);
}

// New versions come by themselves. One button looks now; the other is there when there is a newer one: it fetches it, and opens the app again to put it in.
let drawUpdate = null;
function when(at, now = Date.now()) { // a day is a day of the calendar
  const d = new Date(at), n = new Date(now), day = k => new Date(n.getFullYear(), n.getMonth(), n.getDate() + k).getTime(), h = d.getHours(), time = `${h < 12 ? '오전' : '오후'} ${h % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')}`;
  return now >= at && now - at < 60_000 ? '방금' : at >= day(0) && at < day(1) ? `오늘 ${time}에` : at >= day(-1) && at < day(0) ? `어제 ${time}에` : `${d.getMonth() + 1}월 ${d.getDate()}일에`;
}
function updatePanel() {
  if (!state.update) return ''; const err = errLine(), fine = el('p', { className: 'fine', hidden: true }), now = el('p'), news = el('p', { className: 'news' }), last = el('span', { className: 'last' }); let mine = false; last.setAttribute('role', 'status');
  const failed = ok => { draw(); if (!ok) err.append(' ', btn('다운로드 페이지 ↗', () => call('link', 'site'), 'plain')); };
  const look = btn('업데이트 확인', () => { const p = doing(look, err, async () => { state.update = await call('updateLook'); }); draw(); return p.then(failed); });
  const take = btn('', () => { mine = true; return doing(take, err, async t => { if (state.update.step === 'ready') { t('다시 여는 중'); return call('updateApply'); } t(`${state.update.next.version} 받는 중`); state.update = await call('updateTake'); }).then(ok => { mine = false; failed(ok); }); }, 'main'), more = el('div', { className: 'row' }, take);
  const draw = () => {
    const { version, next, step, looked, looking } = state.update; now.textContent = `지금 ${version} 버전을 쓰고 있어요.`; last.textContent = looking || look.disabled ? '확인하는 중' : looked ? `최신 버전 ${looked.version} · ${when(looked.at)} 확인` : '아직 확인한 적이 없어요';
    news.hidden = more.hidden = !next; news.textContent = next ? `새 버전 ${next.version}${next.notes ? `: ${next.notes}` : ''}` : ''; fine.hidden = step !== 'ready'; fine.textContent = '다 받았어요. 앱을 끝내거나 한동안 쓰지 않으면 새 버전으로 바뀌고, 버튼을 누르면 지금 바뀌어요. 기기에서 하던 일은 계속돼요.';
    if (!mine && next) { take.textContent = step === 'ready' ? '다시 열어 적용' : step === 'fetching' ? `${next.version} 받는 중` : `${next.version} 받기`; take.disabled = step === 'fetching'; }
  };
  drawUpdate = () => { if (now.isConnected) draw(); }; draw();
  const { did } = state.update, done = did ? [el('p', { className: 'fine' }, `${did.version}${/[036]$/.test(did.version) ? '으로' : '로'} 업데이트했어요`), did.notes ? el('p', { className: 'news' }, did.notes) : null].filter(Boolean) : []; // said once
  return el('section', { className: 'panel', id: 'update' }, el('h3', {}, '업데이트'), ...done, now, el('p', {}, '새 버전은 알아서 받고, 앱을 끝내거나 한동안 쓰지 않을 때 바꿔요.'), el('div', { className: 'row look' }, look, last), news, more, fine, err);
}
setInterval(() => drawUpdate?.(), 15_000); // the minutes go on, and the day may change

function limitPanel() {
  if (!state.limit) return ''; const { atOnce: now, most, each } = state.limit, err = errLine(), fine = el('p', { className: 'fine', hidden: true });
  const n = el('select', { onchange: async () => { err.hidden = fine.hidden = true; try { await call('setLimit', Number(n.value)); fine.textContent = `이제 한 번에 ${n.value}대까지 일해요.`; fine.hidden = false; } catch (e) { err.textContent = e.message; err.hidden = false; n.value = String(state.limit.atOnce); } } }, ...Array.from({ length: most }, (_, i) => el('option', { value: String(i + 1), selected: i + 1 === now }, `${i + 1}대`))); n.setAttribute('aria-label', '동시에 일하는 기기');
  return el('section', { className: 'panel' }, el('h3', {}, '동시에 일하는 기기'), el('p', {}, `한 번에 몇 대까지 일할지 정해요. 그중 Mac은 ${each.mac}대, Windows는 ${each.windows}대까지예요. 나머지는 기다렸다가 차례가 되면 알아서 시작해요.`), el('div', { className: 'row' }, n), fine, err);
}

// Claude or Codex on this Mac can send work here once they know this app.
function joinPanel() {
  const err = errLine(), fine = el('p', { className: 'fine', hidden: true }), one = (which, label) => { const b = btn(label, () => doing(b, err, async t => { fine.hidden = true; t('연결하는 중'); const name = await call('joinAi', which); fine.textContent = `${name}에 연결했어요. 새로 여는 대화부터 쓸 수 있어요.`; fine.hidden = false; })); return b; };
  return el('section', { className: 'panel' }, el('h3', {}, 'Claude·Codex 대화창에서 시키기'), el('p', {}, `한 번 연결해 두면 이 ${PC}의 Claude Code나 Codex에서 ‘mac 1에서 테스트 돌려 줘’처럼 말해서 일을 시키고 답을 받을 수 있어요. 키는 넘어가지 않아요.`), el('div', { className: 'row' }, one('claude', 'Claude Code에 연결'), one('codex', 'Codex에 연결')), fine, err);
}

// ---------- a star, once in a while ----------
let wishing = null;
const hub = () => { const n = el('div', { className: 'hub' }, el('span', {}, 'grok-fleet-mac'), el('b', {}, '☆ Star')); n.setAttribute('aria-hidden', 'true'); return n; }; // what to press on GitHub, drawn small
function wish() { // over the list only, a moment after the person came to it, and never over something else
  clearTimeout(wishing); const free = () => state?.star && !view && !sheet.open && step !== 'machines' && ready() && !held && !String(getSelection()).length; if (!free()) return;
  wishing = setTimeout(() => {
    if (!free()) return; state.star = false; call('starShown');
    openSheet('Grok Fleet, 잘 쓰고 계신가요?', el('p', { className: 'wish' }, '마음에 드셨다면 응원해 주세요. 앱을 계속 만드는 데 큰 힘이 돼요.'), hub(), el('p', { className: 'wish' }, 'GitHub가 열리면 로그인하고 오른쪽 위 ‘Star’ 버튼을 눌러 주세요.'), el('div', { className: 'end' }, el('span', { className: 'say' }), btn('다음에 할게요', () => sheet.close(), 'plain'), btn('응원하러 가기 ↗', () => { call('starGo'); sheet.close(); }, 'main')));
  }, 1500);
}
addEventListener('focus', wish);

// ---------- drawing ----------
function render(force) {
  if (!state) return;
  const page = view ? 'view' : !state.source || state.refused ? 'key' : !state.machines.length || step === 'machines' ? 'machines' : 'list';
  const same = page + (page === 'list' ? JSON.stringify(state) + Math.floor(Date.now() / 60_000) : page === 'view' ? view.panes.map(p => p.id + p.name).join() : `${state.refused}${state.broken}${state.machines?.length}`);
  if (page === 'view' && same === shown) return paint();
  if (!force && (same === shown || (page === 'list' && (held || String(getSelection()).length)))) return; // nothing new, or the person is pressing or selecting
  shown = same; strip();
  const at = document.activeElement?.dataset?.key, y = scrollY;
  $('main').replaceChildren(...[page === 'view' ? viewPage() : page === 'key' ? keyPage() : page === 'machines' ? machinesPage() : listPage()].flat().filter(Boolean));
  if (at) document.querySelector(`[data-key="${CSS.escape(at)}"]`)?.focus({ preventScroll: true }); if (view) paint(); else scrollTo(0, y);
}
addEventListener('pointerdown', () => { held = true; }); addEventListener('pointerup', () => { held = false; setTimeout(() => render(), 300); }); addEventListener('pointercancel', () => { held = false; }); addEventListener('blur', () => { held = false; });
setInterval(() => render(), 30_000);

// ---------- too old ----------
// One page over everything, in both windows. What is under it stays as it is, for when the app may work again.
let old = null, pressed = false, wrong = ''; const over = el('dialog', { className: 'halt' }), say1 = el('p', { className: 'why' }), how1 = el('p', { className: 'say' }), bar1 = el('div', { className: 'going', ariaHidden: 'true' }, el('i')), err1 = errLine();
const go1 = btn('', async () => { if (pressed) return; pressed = true; wrong = ''; overdue(); try { await call('updateTake'); await call('updateApply'); } catch (e) { wrong = e.message; pressed = false; } overdue(); }, 'main big'), page1 = btn('다운로드 페이지 열기', () => call('updatePage').catch(() => {}), 'big');
how1.setAttribute('role', 'status'); over.setAttribute('aria-labelledby', 'halt-title'); document.body.append(over);
over.append(el('div', { className: 'grab' }, WIN && SMALL ? icon(line('close'), '닫기', () => window.close()) : ''), el('div', { className: 'halted' }, el('h1', { id: 'halt-title' }, '업데이트가 필요해요'), say1, el('p', { className: 'lead' }, '그록 기기에서 하던 일은 계속돼요. 업데이트하면 답을 받아 와요.'), bar1, how1, err1, el('div', { className: 'row' }, go1, page1)));
over.addEventListener('cancel', e => e.preventDefault()); over.addEventListener('close', () => { if (old && !over.open) over.showModal(); }); // Escape does not get past it
function overdue() {
  if (!old) return; const { step, going, stop, failed } = old, on = going || step === 'fetching', bad = on || pressed ? '' : wrong || failed || '';
  say1.textContent = stop.why; bar1.hidden = !on; err1.textContent = bad; err1.hidden = page1.hidden = !bad; how1.textContent = going ? '앱을 다시 열고 있어요.' : on ? '새 버전을 받고 있어요.' : step === 'ready' ? '새 버전을 다 받았어요.' : ''; how1.hidden = Boolean(bad) || !how1.textContent;
  go1.disabled = pressed || going; go1.textContent = going ? '다시 여는 중' : pressed ? '받는 중' : bad ? '다시 시도' : '지금 업데이트';
}
// Says whether the app is stopped, and shows or takes away the page.
function halt(update) {
  old = update?.stop ? update : null; if (!old) { pressed = false; if (over.open) over.close(); return false; }
  if (old.failed && !old.going && old.step !== 'fetching') pressed = false; if (!over.open) { sheet.close(); over.showModal(); } overdue(); return true;
}
// Asked before the app opens itself again: something open or typed here, also words kept for later, would be lost.
const inUse = () => sheet.open || step === 'machines' || Boolean(view?.panes.some(p => p.id === 'agents')) || [asking.text, draft.what, draft.items].some(t => t.trim()) || [...document.querySelectorAll('input:not([type=checkbox], [type=number]), textarea')].some(n => n.value.trim());
let waiting = false, entered = false; // waiting: stopped before the page had begun; entered: it knows what to show first, which a state that comes earlier does not say
const enter = async begin => { if (halt(await call('updateState'))) waiting = true; else await begin(await call('start')); };
if (!SMALL) {
fleet.onState(s => { if (halt(s.update)) return; if (waiting) { waiting = false; return enter(started).catch(() => {}); } if (!entered) { state = s; return; } if (state && !state.source && s.source) { step = null; web = null; } const was = state; state = s; if (view && (!s.source || s.refused)) { first = true; back(); } settle(was); begin(); render(); drawUpdate?.(); drawHeadless?.(); wish(); });
fleet.onView(v => { if (old) return; if (v.small) return goSmall(); if (v.show) { const list = ready() ? v.show.map(id => state.machines.find(m => m.id === id)).filter(Boolean) : []; if (list.length) { sheet.close(); show(inOrder(list)); } return; }
  if (v.settings || v.compose) { if (!ready() || sheet.open) return; if (v.settings) settings(v.update && 'update'); else if (view) typeHere(); else side({ type: true }); return; } const p = view?.panes.find(x => x.id === v.id); if (!p) return; Object.assign(p, { failed: false }, v); if (view.said?.login && !view.panes.some(x => x.signedOut || x.loading)) view.said = null; paint(); });
const started = ({ carry, ...s }) => { entered = true; myaHas = Boolean(s.myaHas); then = carry.then; Object.assign(asking, { ai: carry.ai, text: carry.text, to: new Set(carry.to) }); state ??= s; if (!state.source) state = s; if (!begin()) render(true); wish(); };
enter(started).catch(e => { $('main').replaceChildren(el('p', { className: 'note' }, e.message)); });
}
