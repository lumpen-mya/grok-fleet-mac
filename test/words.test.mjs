import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import { createRequire } from 'node:module';
const { soft } = createRequire(import.meta.url)('../src/words.cjs');
test("the engine's messages read like the rest of the app", () => {
  for (const [a, b] of [['그록에 연결하지 못했습니다(ETIMEDOUT).', '그록에 연결하지 못했어요(ETIMEDOUT).'], ['맞지 않는 키입니다.', '맞지 않는 키예요.'], ['실행 중입니다.', '실행 중이에요.'], ['값이 비어 있습니다.', '값이 비어 있어요.'], ['보이지 않습니다', '보이지 않아요'], ['따로 결제됩니다.', '따로 결제돼요.'], ['「로그인 필요」', '‘로그인 필요’'], ['종료 코드 1, 20초', '종료 코드 1, 20초'], [null, '']]) assert.equal(soft(a), b);
  for (const f of ['ui/app.js', 'main.cjs', 'job.cjs', 'chrome.cjs', 'update.cjs', 'worker.mjs', 'key.cjs', 'remote.cjs', 'star.cjs', 'win-update.cjs', 'find.cjs']) assert.doesNotMatch(fs.readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8'), /[가-힣]니다/, f);
});
