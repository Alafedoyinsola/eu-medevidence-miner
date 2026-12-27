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
    if (model === 'qwen/qwen3.8-27b') return new Response(JSON.stringify({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] }), { status: 200 });
    return new Response('busy', { status: 503 });
  };
  try { assert.equal(await chat([{ role: 'user', content: 'x' }]), 'ok'); } finally { globalThis.fetch = real; }
  assert.deepEqual(asked, ['openai/gpt-oss-120b', 'gemini-3.5-flash-lite', 'qwen/qwen3.8-27b']);
});

test('each free Groq model is asked in turn before giving up', async () => {
  const asked = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (_, o) => {
    const { model, reasoning_format: format } = JSON.parse(o.body);
    asked.push(model);
    if (model === 'openai/gpt-oss-20b') return new Response(JSON.stringify({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] }), { status: 200 });
    if (model.startsWith('qwen')) assert.equal(format, 'hidden');
    return new Response('Limit 100 requests per day', { status: 429 });
  };
  try { assert.equal(await chat([{ role: 'user', content: 'x' }]), 'ok'); } finally { globalThis.fetch = real; }
  assert.deepEqual(asked.slice(-2), ['qwen/qwen3.8-27b', 'openai/gpt-oss-20b']);
});
