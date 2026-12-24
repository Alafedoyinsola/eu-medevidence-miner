import assert from 'node:assert/strict';
import { test } from 'node:test';
import { keyWords, subjectOf, technicalNames } from '../src/intents/background.js';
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
