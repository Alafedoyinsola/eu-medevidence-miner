import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { chat, llmEnabled } from '../src/sources/llm.js';
import { parseReply } from '../src/intents/llmverdict.js';

test('a model reply becomes a verdict only when it is well formed', () => {
  const r = parseReply('<think>hmm</think>```json\n{"verdict":"false","basis":"evidence","reasoning":"The claim is false: it opened in 1973 [1].","cited":[1]}\n```');
  assert.deepEqual(r, { verdict: 'False', reasoning: 'The claim is false: it opened in 1973 [1].', cited: [1], general: false });
  assert.equal(parseReply('{"verdict":"Probably","reasoning":"Something long enough"}'), null); // not a verdict
  assert.equal(parseReply('The claim is true.'), null); // no JSON
  assert.equal(parseReply('{"verdict":"True","reasoning":""}'), null); // no reasoning
  assert.equal(parseReply('{"verdict":"True","basis":"general knowledge","reasoning":"Widely documented."}').general, true);
});

test('the model is off without a key and model, and talks OpenAI-compatible JSON when on', async () => {
  const saved = { ...process.env };
  delete process.env.LLM_API_KEY;
  assert.equal(llmEnabled(), false);
  let seen;
  const srv = createServer((req, res) => {
    let b = '';
    req.on('data', (d) => (b += d));
    req.on('end', () => {
      seen = { auth: req.headers.authorization, url: req.url, body: JSON.parse(b) };
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }));
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try {
    Object.assign(process.env, { LLM_API_KEY: 'test-key', LLM_MODEL: 'm1', LLM_BASE_URL: `http://127.0.0.1:${srv.address().port}/v1/` });
    assert.equal(llmEnabled(), true);
    assert.equal(await chat([{ role: 'user', content: 'hi' }]), 'ok');
    assert.equal(seen.url, '/v1/chat/completions');
    assert.equal(seen.auth, 'Bearer test-key');
    assert.equal(seen.body.model, 'm1');
    assert.equal(seen.body.temperature, 0);
  } finally {
    srv.close();
    for (const k of ['LLM_API_KEY', 'LLM_MODEL', 'LLM_BASE_URL']) if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
  }
});

test('a rewrite that reads as the opposite verdict is not used', async () => {
  const { agreesWith } = await import('../src/intents/llmverdict.js');
  assert.equal(agreesWith('False', 'The claim is false: Madrid is the capital of Spain.'), true);
  assert.equal(agreesWith('False', 'Barcelona is the capital of Catalonia, not of Spain.'), true);
  assert.equal(agreesWith('False', 'The claim is true: Barcelona is a capital.'), false);
  assert.equal(agreesWith('True', 'The claim is accurate: it opened in 1937.'), true);
  assert.equal(agreesWith('True', 'The claim is false.'), false);
  assert.equal(agreesWith('Mixed', 'Partly true, partly false.'), true);
});

test('FDA label requests are recognised and their drug names read', async () => {
  const { LABEL_REQUEST, labelSubjects } = await import('../src/intents/labelcheck.js');
  const a = 'The official US FDA product label for omeprazole (omeprazole): verify its generic name, route of administration';
  const b = 'confirm the US FDA label generic name, route of administration, labeler, effective date, and primary labeled indication for rosuvastatin.';
  const c = 'Fact-check the official US FDA product label for albuterol (Albuterol Sulfate HFA): verify its generic name';
  for (const t of [a, b, c]) assert.ok(LABEL_REQUEST.test(t), t);
  assert.equal(LABEL_REQUEST.test('Ozempic is approved by the FDA for type 2 diabetes'), false);
  assert.equal(LABEL_REQUEST.test('Barcelona is the capital of Spain'), false);
  assert.deepEqual(labelSubjects(a), ['omeprazole']);
  assert.deepEqual(labelSubjects(b), ['rosuvastatin']);
  assert.deepEqual(labelSubjects(c), ['Albuterol Sulfate HFA', 'albuterol']);
});
