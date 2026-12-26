import test from 'node:test';
import assert from 'node:assert/strict';
import { chat } from '../src/sources/llm.js';

test('when a second-provider model is busy, the other provider is asked before its sibling', async () => {
  Object.assign(process.env, { LLM_API_KEY: 'a', LLM_MODEL: 'openai/gpt-oss-120b', LLM2_API_KEY: 'b' });
  const asked = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (_, o) => {
    const { model } = JSON.parse(o.body);
    asked.push(model);
    if (model === 'openai/gpt-oss-20b') return new Response(JSON.stringify({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] }), { status: 200 });
    return new Response('busy', { status: 503 });
  };
  try { assert.equal(await chat([{ role: 'user', content: 'x' }]), 'ok'); } finally { globalThis.fetch = real; }
  assert.deepEqual(asked, ['openai/gpt-oss-120b', 'gemini-3.5-flash-lite', 'openai/gpt-oss-20b']);
});
