import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { chat, llmEnabled } from '../src/sources/llm.js';
import { finalSentences, universal, universalSearches, ended, parseReply } from '../src/intents/llmverdict.js';

test('a model reply becomes a verdict only when it is well formed', () => {
  const r = parseReply('<think>hmm</think>```json\n{"verdict":"false","basis":"evidence","reasoning":"The claim is false: it opened in 1973 [1].","cited":[1]}\n```');
  assert.deepEqual(r, { verdict: 'False', reasoning: 'The claim is false: it opened in 1973 [1].', cited: [1], general: false });
  assert.equal(parseReply('{"verdict":"Probably","reasoning":"Something long enough"}'), null); // not a verdict
  assert.equal(parseReply('The claim is true.'), null); // no JSON
  assert.match(parseReply('{"verdict":"True","reasoning":"Water carries sound faster【1†L1-L4】【3†L4】","cited":[1,3]}').reasoning, /faster \[1\] \[3\]$/);
  assert.equal(ended('It is faster [Speed of sound]'), 'It is faster [Speed of sound].');
  assert.equal(ended('It is faster. [Speed of sound]'), 'It is faster. [Speed of sound]');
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

test('the second provider answers when the main model is out of requests, and its failure is survived', async () => {
  Object.assign(process.env, { LLM_API_KEY: 'k-one', LLM_MODEL: 'main-x', LLM_BASE_URL: 'https://api.groq.com/openai/v1', LLM2_API_KEY: 'k-two', LLM2_MODEL: 'second-x,second-y' });
  const asked = []; let secondStatus = 200;
  const real = globalThis.fetch;
  globalThis.fetch = async (url, o) => {
    if (String(url).endsWith('/models')) return new Response('{}', { status: secondStatus });
    const { model } = JSON.parse(o.body);
    asked.push([new URL(url).host, model, o.headers.authorization]);
    if (model === 'main-x') return new Response('requests per day (RPD): Limit 100', { status: 429 });
    if (secondStatus === 429 && model === 'second-x') return new Response(`${'x'.repeat(400)} GenerateRequestsPerDayPerProjectPerModel-FreeTier`, { status: 429 });
    if (/^second/.test(model) && secondStatus === 401) return new Response('bad key k-two', { status: 401 });
    return new Response(JSON.stringify({ choices: [{ message: { content: `from ${model}` } }] }));
  };
  try {
    const { chat, checkSecond } = await import('../src/sources/llm.js');
    assert.equal(await chat([{ role: 'user', content: 'x' }]), 'from second-x');
    assert.deepEqual(asked, [['api.groq.com', 'main-x', 'Bearer k-one'], ['generativelanguage.googleapis.com', 'second-x', 'Bearer k-two']]);
    assert.match(await checkSecond(), /key accepted/);
    // Gemini names the daily quota late in a long reply; its next model has a quota of its own
    secondStatus = 429;
    assert.equal(await chat([{ role: 'user', content: 'z' }]), 'from second-y');
    secondStatus = 401;
    assert.match(await chat([{ role: 'user', content: 'y' }]), /^from (?:openai|qwen)/);
    const said = await checkSecond();
    assert.match(said, /HTTP 401/); assert.ok(!said.includes('k-two'));
  } finally {
    globalThis.fetch = real;
    for (const k of ['LLM_API_KEY', 'LLM_MODEL', 'LLM_BASE_URL', 'LLM2_API_KEY', 'LLM2_MODEL']) delete process.env[k];
  }
});

test('a reply cut off mid-sentence goes to the next model, and Gemini gets room to finish', async () => {
  Object.assign(process.env, { LLM_API_KEY: 'k-one', LLM_MODEL: 'main-cut', LLM_BASE_URL: 'https://api.groq.com/openai/v1', LLM2_API_KEY: 'k-two', LLM2_MODEL: 'gemini-cut,gemini-whole' });
  const real = globalThis.fetch; const room = {};
  globalThis.fetch = async (url, o) => {
    const { model, max_tokens } = JSON.parse(o.body); room[model] = max_tokens;
    const cut = /cut/.test(model);
    return new Response(JSON.stringify({ choices: [{ finish_reason: cut ? 'length' : 'stop', message: { content: cut ? 'They reduced the' : 'They reduced deaths.' } }] }));
  };
  try {
    const { chat } = await import('../src/sources/llm.js');
    assert.equal(await chat([{ role: 'user', content: 'x' }], { maxTokens: 900 }), 'They reduced deaths.');
    assert.equal(room['main-cut'], 900); assert.ok(room['gemini-whole'] >= 8000);
  } finally {
    globalThis.fetch = real;
    for (const k of ['LLM_API_KEY', 'LLM_MODEL', 'LLM_BASE_URL', 'LLM2_API_KEY', 'LLM2_MODEL']) delete process.env[k];
  }
});

test('a model that hangs leaves time for the next one', async () => {
  Object.assign(process.env, { LLM_API_KEY: 'k-one', LLM_MODEL: 'main-hangs', LLM_BASE_URL: 'https://api.groq.com/openai/v1', LLM2_API_KEY: 'k-two', LLM2_MODEL: 'quick-one' });
  const real = globalThis.fetch;
  globalThis.fetch = (url, o) => (JSON.parse(o.body).model === 'main-hangs'
    ? new Promise((_, no) => { o.signal.addEventListener('abort', () => no(Object.assign(new Error('aborted'), { name: 'AbortError' }))); })
    : Promise.resolve(new Response(JSON.stringify({ choices: [{ message: { content: 'quick answer' } }] }))));
  try {
    const { chat } = await import('../src/sources/llm.js');
    assert.equal(await chat([{ role: 'user', content: 'x' }], { timeoutMs: 8000 }), 'quick answer');
  } finally {
    globalThis.fetch = real;
    for (const k of ['LLM_API_KEY', 'LLM_MODEL', 'LLM_BASE_URL', 'LLM2_API_KEY', 'LLM2_MODEL']) delete process.env[k];
  }
});

test('a standard\'s levels are read from the article\'s table', async () => {
  const { tablesIn } = await import('../src/sources/wikipedia.js');
  const { tableEvidence } = await import('../src/intents/llmverdict.js');
  const html = '<table class="wikitable"><tbody><tr><th colspan="3">Test levels<sup>[1]</sup></th></tr><tr><td></td><td>Contact discharge</td><td>Air discharge</td></tr><tr><td>Level</td><td>Voltage</td><td>Voltage</td></tr><tr><td>1</td><td>&#177;2&nbsp;kV</td><td>±2 kV</td></tr><tr><td>4</td><td>±8 kV</td><td>±15 kV</td></tr></tbody></table><table class="navbox"><tr><td>x</td></tr><tr><td>y</td></tr></table>';
  const t = tablesIn(html);
  assert.equal(t.length, 1);
  assert.equal(t[0][3], '1 | ±2 kV | ±2 kV');
  const ev = tableEvidence(t, 'Level 4 contact discharge is 8 kV and air discharge is 15 kV');
  assert.match(ev, /Contact discharge \| Air discharge/);
  assert.match(ev, /4 \| ±8 kV \| ±15 kV/);
  assert.equal(tableEvidence(t, 'Paris is the capital of France'), '');
});

test('evidence sentences are picked by what they say about the subject, not by repeating its name', async () => {
  const { closest } = await import('../src/intents/llmverdict.js');
  const list = [
    'The first documented European discovery of the Columbia River occurred in 1775.',
    'Overland explorers entered the valley through the treacherous Columbia River Gorge.',
    'Congress authorized deepening the channel from 40 to 43 feet so that large container ships can reach Portland.',
    'Dredging has maintained the shipping channels of the lower Columbia.',
  ];
  const got = closest(list, 'The Columbia River is too narrow for ships.', 'Columbia River', ['channel', 'feet', 'deepened']);
  assert.equal(got[0], list[2]);
  assert.ok(got.includes(list[3]) && !got.includes(list[0]) && !got.includes(list[1]));
  assert.deepEqual(closest(['There are no bridges across the river.', 'The Amazon River flows east.'], 'The Amazon River has no bridges crossing it.', 'Amazon River'), ['There are no bridges across the river.']);
});

test('a completion date still ahead is marked as an estimate', async () => {
  const { dated } = await import('../src/intents/nctlookup.js');
  assert.equal(dated('2027-06-02', '2026-12-28'), '2027-06-02 (estimated)');
  assert.equal(dated('2027-06', '2026-12-28'), '2027-06 (estimated)');
  assert.equal(dated('2026-12', '2026-12-28'), '2026-12');
  assert.equal(dated('2024-01-05', '2026-12-28'), '2024-01-05');
  assert.equal(dated(null), 'not stated');
});

test('a misconception worded otherwise is offered as evidence, and chance finds are told apart', async () => {
  const { nearMyths, shared } = await import('../src/intents/llmverdict.js');
  const list = [{ text: 'Ostriches do not stick their heads in the sand to hide from enemies or to sleep. This misconception is old.', page: 'List', url: 'u' }, { text: 'Goldfish do not have a memory span of only three seconds. They can be trained.', page: 'List', url: 'u' }];
  const got = nearMyths('ostriches bury their heads in the sand when frightened', list);
  assert.equal(got.length, 1); assert.match(got[0].text, /Ostriches/);
  assert.ok(shared('ostriches bury their heads in the sand when frightened', 'Muffin the Mule is a British puppet show') < 0.34);
});

test('sentences the clip cut from an article\'s opening can still settle a claim', async () => {
  const { closest, pastOpening } = await import('../src/intents/llmverdict.js');
  const paras = ['Ann Example is a former bowler who played for her country. ' + 'She played many seasons of domestic cricket for her home side. '.repeat(3).trim(), 'She is one of four Test bowlers who made their debut after thirty to take more than 100 wickets.', 'She later coached a school team in her home town.'];
  const opening = paras.slice(0, 2).join(' ').slice(0, 150);
  const claim = 'Ann Example is one of four Test bowlers that made their debut after the age of 30 to take more than 100 Test wickets.';
  assert.match(closest(pastOpening(paras, opening), claim, 'Ann Example')[0], /one of four Test bowlers/);
});

test('where a thing is found: the article on the thing leads', async () => {
  const { placedThing, selfPlaced } = await import('../src/intents/background.js');
  assert.equal(placedThing('Where can you find dna in the body?'), 'dna');
  assert.equal(placedThing('Where is the pituitary gland located?'), 'pituitary gland');
  assert.ok(selfPlaced('Where can you find dna in the body?')); assert.ok(selfPlaced('Where is Machu Picchu located?'));
  assert.ok(!selfPlaced('Where is gold found in California?')); assert.ok(!selfPlaced('What is DNA?'));
  for (const q of ['Where can I find information on visas?', 'Where was he found?', 'Where was gold first found in California?', 'What is DNA?']) assert.equal(placedThing(q), null, q);
});

test('a count most passages share is not overturned by one that counts differently', async () => {
  const { countNote } = await import('../src/intents/llmverdict.js');
  const claim = 'Ann Example is one of four Test bowlers that made their debut after the age of 30 to take more than 100 Test wickets.';
  const say = (n) => ({ title: 'x', url: 'u', text: `She was a bowler. … She is one of only ${n} Test bowlers who made their debut after the age of thirty to take more than 100 wickets.` });
  const note = countNote(claim, [say('four'), say('five'), say('four')]);
  assert.match(note, /\[1\] and \[3\] give the count as four/); assert.match(note, /\[2\] says five/);
  assert.doesNotMatch(note, /is True/);
  // the subject's own article agrees: the count holds
  assert.match(countNote(claim, [{ ...say('four'), title: 'Wikipedia: Ann Example' }, say('five'), say('four')]), /verdict on the count is True/);
  // no majority for the claim, or no count in it: nothing is said
  assert.equal(countNote(claim, [say('five'), say('four')]), '');
  assert.equal(countNote(claim, [say('five'), say('five')]), '');
  assert.equal(countNote('Ann Example was a bowler.', [say('four'), say('four')]), '');
});

test('a "too busy" reply is asked again, and is never taken for "nothing found"', async () => {
  const { steady } = await import('../src/sources/wikipedia.js');
  const busy = { error: { code: 'cirrussearch-too-busy-error' } }, good = { query: { search: [{ title: 'Canberra' }] } };
  let n = 0;
  assert.equal(await steady(async () => (++n < 3 ? busy : good), [1, 1]), good); assert.equal(n, 3);
  await assert.rejects(steady(async () => busy, [1, 1]), /too-busy/);
  // any other reply, a missing page included, is handed on as it is
  const missing = { error: { code: 'missingtitle' } };
  assert.equal(await steady(async () => missing, [1]), missing);
});

test('an unreadable verdict is asked for again, and twice unreadable is an error, not an answer', async () => {
  const { readable } = await import('../src/intents/llmverdict.js');
  const good = '{"verdict": "True", "reasoning": "The claim is true, as the passage says.", "cited": [1]}';
  let n = 0;
  assert.equal((await readable(async () => (++n === 1 ? 'I think so' : good))).reply.verdict, 'True'); assert.equal(n, 2);
  await assert.rejects(readable(async () => ''), /unreadable/);
});

test('a claim on every member of a group also searches its subject, and a payment the opposite word', () => {
  const c = 'Every cryptocurrency payment can be reversed within 24 hours if the payer reports it.';
  assert.equal(universal(c).subject, 'cryptocurrency payment');
  assert.deepEqual(universalSearches(c), ['cryptocurrency payment irreversible', 'cryptocurrency payment']);
  assert.deepEqual(universalSearches('All planets have moons'), ['planets']);
  assert.deepEqual(universalSearches('Canberra is the capital of Australia'), []);
  assert.equal(universal('No one can hear sound in space'), null);
});

test('a claim that a payment can be reversed gets the sentences that say it cannot', () => {
  const list = ['Coins are kept in wallets.', 'It lacks protection against fraud, such as chargebacks.', 'Transactions are normally irreversible once confirmed.'];
  assert.deepEqual(finalSentences('Every cryptocurrency payment can be reversed within 24 hours.', list), [list[2], list[1]]);
  assert.deepEqual(finalSentences('Every reaction can be reversed', list), []);
});
