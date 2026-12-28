import assert from 'node:assert/strict';
import { test } from 'node:test';
import { keyWords, renumber, subjectOf, technicalNames, wantsMeaning } from '../src/intents/background.js';
import { matterOf, wikipediaEvidence } from '../src/intents/llmverdict.js';
import { quakeCheck, quakeDates } from '../src/intents/quakecheck.js';
import { parseArxiv } from '../src/sources/arxiv.js';

test('dated earthquakes are read from a claim with their places', () => {
  assert.deepEqual(quakeDates('The earthquake of 19 December 2007 (207 km WSW of Adak, Alaska) released more energy than the one of March 11, 2011.'),
    [{ date: '2007-12-19', place: '207 km WSW of Adak, Alaska' }, { date: '2011-03-11', place: null }]);
});

test('two earthquakes are compared on catalogue magnitudes', async () => {
  const real = globalThis.fetch;
  const row = (mag, place, depth) => ({ properties: { mag, place, magType: 'mww', url: `https://x/${mag}` }, geometry: { coordinates: [0, 0, depth] } });
  globalThis.fetch = async (u) => new Response(JSON.stringify({ features: String(u).includes('starttime=2001-01-01') ? [row(7.5, '10 km N of Alpha', 10)] : [row(6.5, '20 km S of Beta', 90)] }));
  try {
    const c = (rel) => quakeCheck(`The earthquake of 1 January 2001 (10 km N of Alpha) ${rel} than the one of 2 February 2002 (20 km S of Beta).`);
    assert.equal((await c('released more energy')).verdict, 'True');
    assert.equal((await c('was weaker')).verdict, 'False');
    assert.equal((await c('was deeper')).verdict, 'False');
    assert.equal((await c('released 50 times more energy')).verdict, 'Unverified');
    assert.match((await c('released more energy')).reasoning, /roughly 32 times/);
  } finally { globalThis.fetch = real; }
});

test('the wording of a research request is not searched for', () => {
  const q = 'Provide a comprehensive research synthesis on zkEVM Type 1 vs Type 2 equivalence benchmarks.';
  assert.equal(keyWords(q), 'zkEVM Type 1 vs Type 2 equivalence benchmarks');
  assert.deepEqual(technicalNames(q), ['zkEVM']);
  assert.equal(subjectOf('In which year was the Eiffel Tower completed?'), 'In which year was the Eiffel Tower completed?');
});

test('arXiv entries are read with title, year, abstract and link', () => {
  assert.deepEqual(parseArxiv('<feed><entry><id>http://arxiv.org/abs/1</id><title>A\n B</title><published>2025-01-02</published><summary>Text &amp; more</summary></entry></feed>'),
    [{ title: 'A B', year: '2025', abstract: 'Text & more', url: 'https://arxiv.org/abs/1' }]);
});

test('papers for a question joining two subjects cover both, and drop side matches', async () => {
  const { pickPapers } = await import('../src/intents/background.js');
  const p = (title, abstract) => ({ title, abstract, year: '2024', url: title });
  const found = [p('Cache eviction in databases', 'cache eviction policies for storage'), p('Cache pricing for databases', 'cache pricing and storage of data'), p('Gardens', 'cache eviction storage'), p('Cache art', 'cache paintings')];
  assert.deepEqual(pickPapers(found, ['cache', 'eviction', 'pricing', 'storage']).map((x) => x.url).sort(), ['Cache eviction in databases', 'Cache pricing for databases']);
});

test('a key word inside another word does not count', async () => {
  const { pickPapers } = await import('../src/intents/background.js');
  const p = (title, abstract) => ({ title, abstract, year: '2024', url: title });
  assert.deepEqual(pickPapers([p('Bridge loads', 'the current apparent bridge art')], ['bridge', 'rent', 'parent']), []);
  assert.equal(pickPapers([p('Bridge rents', 'pruned bridge rent')], ['bridge', 'rent', 'pruning']).length, 1);
});

test('an evaluation question is told apart from a plain one, and reads articles before papers', async () => {
  const { wantsAssessment, citedIn, backgroundAnswer } = await import('../src/intents/background.js');
  assert.ok(wantsAssessment('Evaluate the Basel III liquidity coverage ratio (LCR) requirements.'));
  assert.ok(wantsAssessment('What are the strengths and weaknesses of carbon taxes?'));
  assert.ok(!wantsAssessment('What is the significance of the Magna Carta?'));
  assert.deepEqual([...citedIn('A [2]. B [1][2].')], [2, 1]);

  const real = globalThis.fetch;
  const asked = [];
  const inverted = Object.fromEntries('Tidal barrage flood protection performance measured across eleven estuaries shows fewer inundation events alongside higher maintenance spending and altered sediment'.split(' ').map((w, k) => [w, [k]]));
  globalThis.fetch = async (u) => {
    const url = String(u?.url ?? u); asked.push(new URL(url).hostname);
    const body = /openalex/.test(url)
      ? { results: [{ id: 'https://openalex.org/W1', title: 'Tidal barrage flood protection', publication_year: 2020, doi: 'https://doi.org/10.1/x', abstract_inverted_index: inverted }] }
      : { query: { search: [] } };
    return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
  };
  try {
    const r = await backgroundAnswer('Evaluate tidal barrage flood protection.');
    assert.match(r.text, /Tidal barrage flood protection/);
    assert.equal(r.papers, 1);
    assert.ok(!asked.some((h) => /arxiv/.test(h)));
  } finally { globalThis.fetch = real; }
});

test('papers come from Crossref when OpenAlex refuses the request', async () => {
  const { backgroundAnswer } = await import('../src/intents/background.js');
  const real = globalThis.fetch;
  const unread = [];
  globalThis.fetch = async (u) => {
    const url = String(u?.url ?? u);
    if (/openalex/.test(url)) return new Response('{}', { status: 429 });
    const body = /crossref/.test(url)
      ? { message: { items: [{ DOI: '10.1/hedge', title: ['Hedgerow planting and soil erosion'], issued: { 'date-parts': [[2021]] }, abstract: '<jats:p>Hedgerow planting reduced soil erosion on sloping farmland over nine seasons, with the largest gains on the steepest plots and none on level ground.</jats:p>' }] } }
      : { query: { search: [] } };
    return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
  };
  try {
    const r = await backgroundAnswer('Assess hedgerow planting against soil erosion.', unread);
    assert.deepEqual(r.sources, ['https://doi.org/10.1/hedge']);
    assert.doesNotMatch(r.text, /jats/);
    assert.deepEqual(unread, ['OpenAlex']);
  } finally { globalThis.fetch = real; }
});

test('a synthesis reads published work as well as preprints, each paper once', async () => {
  const { wantsSynthesis, interleave } = await import('../src/intents/background.js');
  assert.ok(wantsSynthesis('Provide a comprehensive research synthesis on tidal turbine blades.'));
  assert.ok(!wantsSynthesis('What is the significance of the Magna Carta?'));
  const p = (title) => ({ title });
  assert.deepEqual(interleave([p('OpenAlex 2023: Blade fatigue'), p('OpenAlex 2021: Rotor wear')], [p('arXiv 2022: Blade Fatigue.'), p('arXiv 2020: Biofouling')]).map((x) => x.title),
    ['OpenAlex 2023: Blade fatigue', 'OpenAlex 2021: Rotor wear', 'arXiv 2020: Biofouling']);
});

test('grouped citations count: every source an answer cites is listed, and a made-up one is refused', async () => {
  const { citedIn, groundedAnswer } = await import('../src/intents/background.js');
  const { splitCites } = await import('../src/intents/llmverdict.js');
  assert.equal(splitCites('A [1, 2, 6]. B [2-4]. C [3].'), 'A [1][2][6]. B [2][3][4]. C [3].');
  assert.equal(splitCites('Range [2019-2021] stays.'), 'Range [2019-2021] stays.');
  assert.deepEqual([...citedIn('A [1, 2]. B [4\u20136].')], [1, 2, 4, 5, 6]);
  const reply = (t) => JSON.stringify({ answer: t });
  assert.equal(groundedAnswer(reply('Two standards cover this subject [1, 3].'), 3), 'Two standards cover this subject [1][3].');
  assert.equal(groundedAnswer(reply('Two standards cover this subject [1, 9].'), 3), null);
});

test('a synthesis on standards names the issued ones, from their Crossref records', async () => {
  const { crossrefStandards } = await import('../src/sources/crossref.js');
  const { backgroundAnswer } = await import('../src/intents/background.js');
  const real = globalThis.fetch;
  globalThis.fetch = async (u) => {
    if (!String(u).includes('type:standard')) return new Response('{}', { status: 404 });
    return new Response(JSON.stringify({ message: { items: [
      { title: ['IEEE Standard for Beehive Telemetry'], DOI: '10.1/a', publisher: 'IEEE' },
      { title: ['Internet of Things. Telemetry'], DOI: '10.1/b', publisher: 'BSI' }] } }), { headers: { 'content-type': 'application/json' } });
  };
  try {
    assert.equal((await crossrefStandards('beehive telemetry')).length, 2);
    const r = await backgroundAnswer('Provide a comprehensive research synthesis on beehive telemetry standards.');
    assert.match(r.text, /IEEE Standard for Beehive Telemetry/);
    assert.deepEqual(r.sources, ['https://doi.org/10.1/a']);
  } finally { globalThis.fetch = real; }
});

test('an answer without citations is asked for once more rather than replaced by quotations', async () => {
  const { backgroundAnswer } = await import('../src/intents/background.js');
  const real = globalThis.fetch; const env = { ...process.env };
  Object.assign(process.env, { LLM_API_KEY: 'k', LLM_MODEL: 'retry/model', LLM_BASE_URL: 'https://llm.test/v1' });
  delete process.env.LLM2_API_KEY;
  let n = 0;
  globalThis.fetch = async (u) => {
    if (!String(u).includes('llm.test')) return new Response('{}', { status: 404 });
    n++;
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ answer: n === 1 ? 'Gourd kilns fire evenly at low heat, it is said.' : 'Gourd kilns fire evenly at low heat [1].' }) } }] }));
  };
  try {
    const r = await backgroundAnswer('Investigate gourd kilns.', [], [{ title: 'Paper: gourd kilns', url: 'https://x.test/1', text: 'Gourd kilns fire evenly at low heat.', paper: true }]);
    assert.equal(n, 2);
    assert.ok(r.modelWritten);
    assert.match(r.text, /low heat \[1\]/);
  } finally { globalThis.fetch = real; for (const k of ['LLM_API_KEY', 'LLM_MODEL', 'LLM_BASE_URL', 'LLM2_API_KEY']) { if (env[k] === undefined) delete process.env[k]; else process.env[k] = env[k]; } }
});

test('a question on why something matters reads the whole introduction', async () => {
  for (const q of ['What is the significance of the Testing Charter?', 'Why was the Testing Charter so important?', 'What is the legacy of the Testing Charter?']) assert.ok(wantsMeaning(q), q);
  for (const q of ['Is the result statistically significant?', 'Who signed the Testing Charter?', 'Evaluate the importance of the Testing Charter']) assert.ok(!wantsMeaning(q), q);
  assert.deepEqual(['Why was the Rosetta Stone so important?', 'What is the importance of biodiversity?', 'What was the significance of the Treaty of Westphalia in European history?', 'Why is photosynthesis important to life?'].map(matterOf), ['Rosetta Stone', 'biodiversity', 'Treaty of Westphalia', 'photosynthesis']);
  const real = globalThis.fetch;
  const pad = 'It was drawn up over many months of talks between the two sides, who trusted each other little. '.repeat(6);
  const extract = [`The Testing Charter is a charter of rights. ${pad}`, `It was reissued twice. ${pad}`, `It influenced the constitution of Exampleland. ${pad}`].join('\n');
  globalThis.fetch = async (u) => new Response(JSON.stringify(/prop=extracts/.test(String(u)) ? { query: { pages: [{ title: 'Testing Charter', extract }] } } : { query: { search: [{ title: 'Testing Charter' }], pages: [{ title: 'Testing Charter' }] } }));
  try {
    const q = 'What is the significance of the Testing Charter?';
    assert.match((await wikipediaEvidence(q, { query: 'significance Testing Charter', meaning: true }))[0].text, /constitution of Exampleland/);
  } finally { globalThis.fetch = real; }
});

test('sources are numbered from 1 in the order the answer cites them', () => {
  const ev = ['a', 'b', 'c', 'd'].map((title) => ({ title }));
  const r = renumber('First [4]. Second [2][4]. Third [2].', ev);
  assert.equal(r.answer, 'First [1]. Second [2][1]. Third [2].');
  assert.deepEqual(r.used.map((e) => e.title), ['d', 'b']);
});
