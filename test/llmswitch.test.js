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

test('a request too big for what is left of the minute goes to the next model without being refused first', async () => {
  const { chat, waitFor } = await import('../src/sources/llm.js');
  const env = { ...process.env }; const real = globalThis.fetch;
  Object.assign(process.env, { LLM_API_KEY: 'k', LLM_MODEL: 'tpm/main', LLM_BASE_URL: 'https://api.groq.com/openai/v1', LLM_FALLBACK_MODEL: 'tpm/small' });
  for (const k of ['LLM2_API_KEY', 'LLM3_API_KEY']) delete process.env[k];
  const asked = []; let more = {};
  globalThis.fetch = async (_, o) => { asked.push(JSON.parse(o.body).model); return new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), { headers: { 'x-ratelimit-limit-tokens': '8000', 'x-ratelimit-remaining-tokens': '3000', ...more } }); };
  try {
    await chat([{ role: 'user', content: 'x' }], { maxTokens: 1600 });
    await chat([{ role: 'user', content: 'x'.repeat(12000) }], { maxTokens: 1600 }); // 4,600 needed: 12 s away
    await chat([{ role: 'user', content: 'x' }], { maxTokens: 1000 });
    assert.deepEqual(asked, ['tpm/main', 'tpm/small', 'tpm/main']);
    assert.equal(waitFor('tpm/main', 8000, Date.now() + 60_000), 0); assert.equal(waitFor('tpm/main', 9000), Infinity); assert.equal(waitFor('unknown', 9000), 0);
    more = { 'x-ratelimit-remaining-requests': '0', 'x-ratelimit-reset-requests': '14m24s' };
    await chat([{ role: 'user', content: 'x' }], { maxTokens: 1000 });
    await chat([{ role: 'user', content: 'x' }], { maxTokens: 1000 });
    assert.deepEqual(asked.slice(3), ['tpm/main', 'tpm/small']);
  } finally { globalThis.fetch = real; for (const k of ['LLM_API_KEY', 'LLM_MODEL', 'LLM_BASE_URL', 'LLM_FALLBACK_MODEL', 'LLM2_API_KEY', 'LLM3_API_KEY']) { if (env[k] === undefined) delete process.env[k]; else process.env[k] = env[k]; } }
});
