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

test('the same model at a third provider takes over from the main one, and small jobs pass it by', async () => {
  Object.assign(process.env, { LLM_API_KEY: 'a', LLM_MODEL: 'main-z', LLM2_API_KEY: 'b', LLM2_MODEL: 'second-z', LLM3_API_KEY: 'c' });
  const asked = []; let status = 200;
  const real = globalThis.fetch;
  globalThis.fetch = async (url, o) => {
    if (String(url).endsWith('/models')) return new Response('{}');
    const { model } = JSON.parse(o.body);
    asked.push(`${new URL(url).host} ${model} ${o.headers.authorization}`);
    if (model === 'main-z') return new Response('Limit 100 requests per day', { status: 429 });
    if (model === 'gpt-oss-120b' && status !== 200) return new Response('payment required', { status });
    return new Response(JSON.stringify({ choices: [{ message: { content: model }, finish_reason: 'stop' }] }));
  };
  try {
    const { checkSecond } = await import('../src/sources/llm.js');
    assert.equal(await chat([{ role: 'user', content: 'x' }]), 'gpt-oss-120b');
    assert.equal(asked.at(-1), 'api.cerebras.ai gpt-oss-120b Bearer c');
    assert.notEqual(await chat([{ role: 'user', content: 'x' }], { light: true }), 'gpt-oss-120b');
    assert.match(await checkSecond(), /third AI provider: api\.cerebras\.ai gpt-oss-120b, key accepted/);
    status = 402; // free credit used up: the second provider answers
    assert.equal(await chat([{ role: 'user', content: 'x' }]), 'second-z');
  } finally { globalThis.fetch = real; delete process.env.LLM3_API_KEY; }
});
