// Turns what the person filled in into the job file the engine reads. Everything the page sends is checked here, not in the page.
const AIS = ['grok', 'claude', 'codex', 'gemini'], MODELS = ['opus', 'sonnet', 'haiku', 'fable'];
const two = n => String(n).padStart(2, '0');
const jobName = d => `app-${two(d.getFullYear() % 100)}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`;

function toJob(form, machines, now = new Date()) {
  const bad = m => { throw new Error(m); }, text = v => (typeof v === 'string' ? v.trim() : '');
  const ids = [...new Set(Array.isArray(form?.machines) ? form.machines : [])].filter(id => machines.some(m => m.id === id));
  if (!ids.length) bad('일할 기기를 하나 이상 골라 주세요.');
  const name = jobName(now), what = text(form.what);
  if (!what) bad(form.kind === 'command' ? '실행할 명령을 적어 주세요.' : '시킬 일을 적어 주세요.');
  if (what.length > 20_000) bad('시킬 일이 너무 길어요. 20,000자까지 쓸 수 있어요.');
  if (form.kind === 'command') {
    const shards = Number(form.shards ?? 1);
    if (!Number.isInteger(shards) || shards < 1 || shards > 200) bad('1개부터 200개까지 나눌 수 있어요.');
    return { name, machines: ids, shards, command: what };
  }
  if (!AIS.includes(form.ai)) bad('일할 AI를 골라 주세요.');
  if (form.ai === 'gemini' && form.paid !== true) bad('Gemini는 쓴 만큼 요금이 나가요. 확인 칸을 체크하고 시작해 주세요.');
  const items = [...new Set(text(form.items).split('\n').map(l => l.trim()).filter(Boolean))];
  if (items.length > 200) bad('목록은 200줄까지 적을 수 있어요.');
  const prompt = items.length && !what.includes('{item}') ? `${what}\n\n이번에 맡은 것: {item}` : what;
  return { name, machines: ids, ...(items.length ? { items } : { shards: 1 }), prompt, ai: form.ai, ...(form.ai === 'claude' && MODELS.includes(form.model) && { model: form.model }), ...(form.ai === 'gemini' && { allowPaidModel: true }) };
}
module.exports = { toJob, jobName };
