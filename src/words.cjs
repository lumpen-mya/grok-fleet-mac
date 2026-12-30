// The shared engine speaks the stiff way of a command line; the app speaks softly. Only the engine's own messages go through here, never an answer.
const END = [['하십시오', '해 주세요'], ['아닙니다', '아니에요'], ['적습니다', '적어 주세요'], ['누릅니다', '눌러 주세요'], ['바꿉니다', '바꿔 주세요'], ['봅니다', '확인해 주세요'], ['씁니다', '써요'], ['납니다', '나요'], ['돕니다', '돌아요'], ['됩니다', '돼요'], ['합니다', '해요'], ['쓰입니다', '쓸 수 있어요'], ['시킵니다', '시켜 주세요'], ['기다립니다', '기다려요'], ['옮깁니다', '옮겨요'], ['뺍니다', '빼요'], ['집니다', '져요'], ['갑니다', '가요']];
const closed = c => { const n = c.charCodeAt(0) - 0xac00; return n >= 0 && n < 11172 && n % 28 > 0; };
const soft = t => END.reduce((s, [a, b]) => s.replaceAll(a, b), String(t ?? '')).replace(/([가-힣])습니다/g, '$1어요').replace(/([않같많])어요/g, '$1아요').replace(/([가-힣])입니다/g, (_, c) => `${c}${closed(c) ? '이에요' : '예요'}`).replaceAll('「', '‘').replaceAll('」', '’');
module.exports = { soft };
