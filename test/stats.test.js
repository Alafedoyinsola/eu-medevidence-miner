import assert from 'node:assert/strict';
import { test } from 'node:test';
import { namesNoCondition } from '../src/intents/registercounts.js';
import { statCheck, statClaim } from '../src/intents/statcheck.js';
import { parseTrialQuestion } from '../src/parse.js';

test('a rise or fall in a national figure is read from a claim', () => {
  assert.deepEqual(statClaim('Zambia, 2004 to 2010: a report says the renewable share of final energy consumption rose.'), { indicator: 'EG.FEC.RNEW.ZS', from: 2004, to: 2010, up: true });
  assert.equal(statClaim('Unemployment in Spain rose by 12 points from 2007 to 2013.').up, null);
  assert.equal(statClaim('Unemployment in Spain did not rise from 2007 to 2013.')?.up ?? null, null);
  assert.equal(statClaim('Life expectancy of women in Peru rose from 2000 to 2010.'), null);
  assert.equal(statClaim('Vitamin D prevents colds.'), null);
});

test('the verdict compares the first and last year', async () => {
  const real = globalThis.fetch;
  globalThis.fetch = async (u) => new Response(JSON.stringify(/indicator/.test(String(u))
    ? [{ lastupdated: '2026-01-01' }, [['2010', 40], ['2007', 55], ['2004', 41]].map(([date, value]) => ({ date, value, indicator: { value: 'Renewable energy consumption (%)' } }))]
    : [{}, [{ id: 'AAA', name: 'Niger' }, { id: 'BBB', name: 'Nigeria' }]]));
  try {
    const c = await statCheck('In Nigeria the renewable share of energy consumption rose from 2004 to 2010.');
    assert.equal(c.verdict, 'False'); assert.match(c.reasoning, /in Nigeria.*fell from 41 in 2004 to 40 in 2010/); assert.match(c.reasoning, /both ways/);
    assert.equal((await statCheck('In Nigeria the renewable share of energy consumption fell from 2004 to 2010.')).verdict, 'True');
    assert.equal(await statCheck('In Niger and Nigeria the renewable share of energy consumption fell from 2004 to 2010.'), null);
  } finally { globalThis.fetch = real; }
});

test('a question about the registers is told apart from one about a condition', () => {
  const none = (q) => namesNoCondition(parseTrialQuestion(q).condition);
  assert.ok(none('Compare public clinical trial registry coverage for multi-country Phase II/III studies operating across Germany and the United Kingdom in 2026.'));
  assert.ok(none('How many phase 3 trials are running in Poland?'));
  assert.ok(!none('phase III trials for psoriasis in Germany'));
  assert.ok(!none('Recruiting phase 3 trials of semaglutide in Poland'));
  assert.ok(!none('Which registries cover rare disease trials in France?'));
});

test('ClinicalTrials.gov stands in when ISRCTN is down', async () => {
  const { researchTrials } = await import('../src/intents/trials.js');
  const real = globalThis.fetch;
  const asked = [];
  globalThis.fetch = async (u) => {
    asked.push(String(u));
    if (!/clinicaltrials\.gov/.test(String(u))) return new Response('down', { status: 503 });
    return new Response(JSON.stringify({ totalCount: 1, studies: [{ protocolSection: { identificationModule: { nctId: 'NCT00000001', briefTitle: 'Gout trial' }, statusModule: { overallStatus: 'NOT_YET_RECRUITING' }, designModule: { phases: ['PHASE2'] } } }] }));
  };
  try {
    const r = await researchTrials({ question: 'clinical trials for gout in Wales' });
    assert.match(r.answer, /ISRCTN could not be read.*ClinicalTrials\.gov, read in its place: 1 trial with a site in Wales.*NCT00000001.*Not yet recruiting/s);
    assert.ok(asked.some((u) => /query\.locn=%22Wales%22/.test(u)));
  } finally { globalThis.fetch = real; }
});

test('"improve" in a question that is not medical still reaches Wikipedia', async () => {
  const { researchTrials } = await import('../src/intents/trials.js');
  const real = globalThis.fetch;
  let pubmed = () => new Response(JSON.stringify({ esearchresult: { idlist: [], count: '0' } }));
  globalThis.fetch = async (u) => {
    const url = String(u);
    if (/esearch/.test(url)) return pubmed();
    if (/euclinicaltrials/.test(url)) return new Response(JSON.stringify({ data: [], pagination: { totalRecords: 0, totalPages: 0 } }));
    if (/wikipedia/.test(url) && /list=search/.test(url)) return new Response(JSON.stringify({ query: { search: [{ title: 'Hash table' }] } }));
    if (/wikipedia/.test(url)) return new Response(JSON.stringify({ query: { pages: [{ title: 'Hash table', extract: 'A hash table is a data structure that maps keys to values by means of a hash function, so that lookups take constant time on average.' }] } }));
    return new Response('down', { status: 503 });
  };
  try {
    const r = await researchTrials({ question: 'How do hash tables improve lookup speed over lists?' });
    assert.match(r.answer, /From Wikipedia: \[1\] Hash table/);
    assert.ok(!/ISRCTN/.test(r.answer)); // it could not be read, so nothing is said of what it holds
    assert.ok(!/PubMed/.test(r.answer));
    pubmed = () => new Response('down', { status: 503 });
    assert.match((await researchTrials({ question: 'How do hash tables reduce collisions with chaining?' })).answer, /PubMed could not be read just now/);
  } finally { globalThis.fetch = real; }
});

test('the names in a question are read without its instruction word', async () => {
  const { namesIn } = await import('../src/intents/llmverdict.js');
  const { keyWords } = await import('../src/intents/background.js');
  const q = 'Examine the Royal Observatory of Belgium (ROB) sunspot records for the Maunder Minimum.';
  assert.deepEqual(namesIn(q), ['Royal Observatory of Belgium', 'Maunder Minimum']);
  assert.equal(keyWords(q), 'Royal Observatory Belgium sunspot records Maunder Minimum');
  assert.deepEqual(namesIn('How do tides work?'), []);
});
