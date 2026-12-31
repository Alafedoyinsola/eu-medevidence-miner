import assert from 'node:assert/strict';
import { test } from 'node:test';
import { namesNoCondition } from '../src/intents/registercounts.js';
import { statCheck, statClaim, valueClaim } from '../src/intents/statcheck.js';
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

test('register counts say what is missing without ISRCTN and name no made-up condition', async () => {
  const { researchTrials } = await import('../src/intents/trials.js');
  const real = globalThis.fetch;
  globalThis.fetch = async (u) => (/clinicaltrials\.gov/.test(String(u)) ? new Response(JSON.stringify({ totalCount: 12, studies: [] })) : new Response('down', { status: 404 }));
  try {
    const r = await researchTrials({ question: 'Compare public clinical trial registry coverage for multi-country Phase II/III studies operating across Germany and the United Kingdom in 2026.' });
    assert.match(r.answer, /ISRCTN \(the UK-based register.*could not be read just now, so UK trials registered only there are not counted/);
    assert.equal(r.parsed.condition, null); assert.match(r.partial, /ISRCTN/);
  } finally { globalThis.fetch = real; }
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

test('a figure stated for one year is read from a claim', () => {
  const c = valueClaim('Kenya / modelled unemployment rate of the labour force / 2019: a student wrote 7.25%.');
  assert.equal(c.indicator, 'SL.UEM.TOTL.ZS'); assert.equal(c.year, 2019); assert.equal(c.value, 7.25); assert.equal(c.op, '='); assert.ok(c.named);
  assert.equal(valueClaim('Infant mortality in Peru was 11 per 1,000 live births in 2019.').value, 11);
  assert.equal(valueClaim('GDP growth in Brazil was -3.3% in 2020.').value, -3.3);
  assert.equal(valueClaim('The population of Kenya was over 50 million in 2020.').op, '>');
  // a peak, a month, a change or a negation is another claim
  for (const t of ['Inflation in Peru reached 9.1% in 2022.', 'Inflation in Peru was 9.1% in June 2022.', 'Unemployment in Peru fell by 2% in 2022.', 'Unemployment in Peru was not 2% in 2022.', 'Unemployment in Peru was 2% in 2022 and 3% in 2023.']) assert.equal(valueClaim(t), null, t);
});

test('a stated figure is compared at the precision written', async () => {
  const real = globalThis.fetch;
  globalThis.fetch = async (u) => new Response(JSON.stringify(/indicator/.test(String(u))
    ? [{ lastupdated: '2026-01-01' }, [{ date: '2022', value: 3.646, indicator: { value: 'Unemployment (modeled ILO estimate)' } }]]
    : [{}, [{ id: 'AAA', name: 'Niger' }, { id: 'BBB', name: 'Nigeria' }]]));
  try {
    const v = async (t) => (await statCheck(t))?.verdict ?? null;
    assert.equal(await v('Niger, modelled unemployment rate, 2022: 2.87%.'), 'False');
    assert.equal(await v('Niger, modelled unemployment rate, 2022: 3.65%.'), 'True');
    assert.equal(await v('Niger, modelled unemployment rate, 2022: 3.6%.'), 'True');
    assert.equal(await v('Unemployment in Niger was 5.3% in 2022.'), null); // may be the national office's own count
    assert.equal(await v('Modelled unemployment in Agadez, Niger was 9% in 2022.'), null);
  } finally { globalThis.fetch = real; }
});

test('a figure copied from another year is false, one since revised is mostly true', async () => {
  const real = globalThis.fetch;
  globalThis.fetch = async (u) => new Response(JSON.stringify(/sources\/57/.test(String(u))
    ? { source: { data: [{ value: 70.55512, variable: [{ concept: 'Version', id: '202004', value: '2020 Apr' }] }] } }
    : /indicator/.test(String(u)) ? [{}, [{ date: '2017', value: 70.12345 }, { date: '2018', value: 70.45678 }].map((x) => ({ ...x, indicator: { value: 'Life expectancy' } }))]
      : [{}, [{ id: 'AAA', name: 'Niger' }]]));
  try {
    const v = (n) => statCheck(`Niger, in 2018, life expectancy at birth = ${n} years.`);
    assert.equal((await v('70.45678')).verdict, 'True');
    const wrong = await v('70.12345'); assert.equal(wrong.verdict, 'False'); assert.match(wrong.answer, /for 2017, not 2018/);
    const old = await v('70.55512'); assert.equal(old.verdict, 'Mostly True'); assert.match(old.answer, /2020 Apr release/);
  } finally { globalThis.fetch = real; }
});

test('a threshold claim is judged however its sentence opens', async () => {
  const real = globalThis.fetch;
  globalThis.fetch = async (u) => new Response(JSON.stringify(/indicator/.test(String(u))
    ? [{}, [{ date: '2022', value: 35.4, indicator: { value: 'Mortality rate, infant (per 1,000 live births)' } }]]
    : [{}, [{ id: 'AAA', name: 'Niger' }]]));
  try {
    const v = async (t) => (await statCheck(t))?.verdict ?? null;
    const about = 'that is what a brochure says about the infant mortality rate, per 1,000 live births, in Niger for 2022.';
    assert.equal(await v(`Above 44 deaths per 1,000 live births: ${about}`), 'False');
    assert.equal(await v(`Below 44 deaths per 1,000 live births: ${about}`), 'True');
    assert.equal(await v(`At least 35.4 deaths per 1,000 live births: ${about}`), 'True');
    assert.equal(await v(`No more than 30 deaths per 1,000 live births: ${about}`), 'False');
    assert.equal(await v('Infant mortality in Niger was 37 per 1,000 live births in 2022.'), 'False');
    assert.equal(await v('Infant mortality in Agadez, Niger was 44 per 1,000 live births in 2022.'), null);
  } finally { globalThis.fetch = real; }
});
