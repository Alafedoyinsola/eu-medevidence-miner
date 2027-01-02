import assert from 'node:assert/strict';
import { test } from 'node:test';
import { placesIn, whoFigures, whoIndicators, yearly } from '../src/sources/who.js';
import { compared, heatSentences, outputTitles, rankings, settle } from '../src/intents/llmverdict.js';

const C = [['NGA', 'Nigeria'], ['NER', 'Niger'], ['GIN', 'Guinea'], ['GNQ', 'Equatorial Guinea'], ['WLD', 'World']].map(([id, name]) => ({ id, name, names: [name.toLowerCase()] }));

test('a question on national health figures is told apart from one on treatment', () => {
  assert.equal(whoIndicators('What are the WHO malaria estimates for Nigeria?')[0], 'MALARIA_EST_CASES');
  assert.equal(whoIndicators('How many people are living with HIV in Kenya?')[0], 'HIV_0000000001');
  assert.equal(whoIndicators('Malaria vaccine trials in Nigeria: number of cases prevented'), null);
  assert.ok(whoIndicators('Malaria killed more than 100,000 people in Nigeria in 2020.'));
  assert.equal(whoIndicators('What aids digestion rates?'), null);
  assert.equal(whoIndicators('Who discovered the malaria parasite?'), null);
});

test('a longer place name is not read as the shorter one inside it', () => {
  assert.deepEqual(placesIn('malaria deaths in Equatorial Guinea and Nigeria', C).map((p) => p.id), ['GNQ', 'NGA']);
  assert.deepEqual(placesIn('malaria deaths worldwide', C).map((p) => p.id), ['GLOBAL']);
});

test('only the whole population is read, and a projection is left out', () => {
  const r = (TimeDim, Dim1, Value, Dim3 = null) => ({ TimeDim, Dim1, Dim3, Value, NumericValue: 1 });
  assert.deepEqual(yearly([r(2020, 'SEX_BTSX', '1 234 567 [1 000 000-2 000 000]'), r(2020, 'SEX_MLE', '5'), r(2030, null, '9')], 2026), { 2020: '1,234,567 (range 1,000,000 to 2,000,000)' });
  assert.deepEqual(yearly([r(2020, null, '1'), r(2020, 'OTHER', '2'), r(2019, null, '3')], 2026), { 2019: '3' });
  const age = (Dim2, Value) => ({ ...r(2021, 'SEX_BTSX', Value), Dim2 });
  assert.deepEqual(yearly([age('AGEGROUP_YEARS15-29', '20'), age('AGEGROUP_YEARSALL', '17'), age('AGEGROUP_YEARS70PLUS', '25')], 2026), { 2021: '17' });
});

test('the passage states the latest figure and the year asked about', async () => {
  const real = globalThis.fetch;
  globalThis.fetch = async (u) => new Response(JSON.stringify(/worldbank/.test(String(u)) ? [{}, C.map(({ id, name }) => ({ id, name }))]
    : /Indicator\?/.test(String(u)) ? { value: [{ IndicatorName: 'Maternal mortality ratio' }] }
      : { value: [[2023, '993'], [2017, '1 001'], [2001, '1 200']].map(([TimeDim, Value]) => ({ TimeDim, Value, NumericValue: 1 })) }));
  try {
    const [e, ...rest] = await whoFigures('What was the maternal mortality rate in Nigeria in 2017?');
    assert.equal(rest.length, 0);
    assert.match(e.text, /993 in 2023, the latest year/); assert.match(e.text, /2017: 1,001/); assert.match(e.url, /MDG_0000000026.*NGA/);
  } finally { globalThis.fetch = real; }
});

test('a claim on which country produces more leads to the articles on that output', () => {
  assert.deepEqual(outputTitles('Australia produced more gold than China in 2020.').slice(0, 2), ['Gold mining in China', 'Gold production in China']);
  assert.deepEqual(outputTitles('Paris is larger than Berlin.'), []);
});

test('the country list of the WHO stands in when the World Bank is down', async () => {
  const { execFileSync } = await import('node:child_process');
  const src = `globalThis.fetch = async (u) => /worldbank/.test(String(u)) ? new Response('no', { status: 404 }) : new Response(JSON.stringify({ value: /DIMENSION/.test(String(u)) ? [{ Code: 'KEN', Title: 'Kenya' }] : /Indicator\\?/.test(String(u)) ? [{ IndicatorName: 'Maternal mortality ratio' }] : [{ TimeDim: 2023, Value: '149', NumericValue: 149 }] }));
    const { whoFigures } = await import('./src/sources/who.js');
    console.log((await whoFigures('maternal mortality rate in Kenya'))[0].text);`;
  assert.match(execFileSync(process.execPath, ['--input-type=module', '-e', src], { encoding: 'utf8' }), /figures for Kenya.*149 in 2023/);
});

test('a verdict from memory gives way to the passages, and is dropped when it does not hold', () => {
  const memory = (verdict) => ({ verdict, general: true, cited: [] });
  const read = { verdict: 'False', general: false, cited: [1] };
  assert.equal(settle(memory('True'), read), read);
  assert.equal(settle(memory('True'), memory('False')), null);
  assert.equal(settle(memory('True'), memory('Mostly True')).verdict, 'True');
  assert.equal(settle(memory('True'), null).verdict, 'True');
});

test('the sentences that rank producers are set out for a claim on output', () => {
  const ev = [{ text: 'Gold is a metal. China has been the largest gold producer since 2007.' }];
  assert.match(rankings('Australia produced more gold than China in 2020.', ev), /\[1\] China has been the largest gold producer since 2007/);
  assert.equal(rankings('Paris is larger than Berlin.', ev), '');
});

test('both sides of a comparison are read', () => {
  assert.deepEqual(compared('A bolt of lightning is hotter than the surface of the Sun.'), ['Lightning', 'Sun']);
  assert.deepEqual(compared('The Eiffel Tower is taller than the Statue of Liberty.'), ['Eiffel Tower', 'Statue of Liberty']);
  assert.deepEqual(compared('Venus is hotter than Mercury.'), ['Venus', 'Mercury']);
  assert.deepEqual(compared('Vitamin C prevents colds.'), []);
});

test('a sentence giving degrees is read even when it never says temperature', () => {
  const list = ['Lightning is a discharge.', 'The air around a flash of lightning reaches 30,000 °C.', 'Rain falls at 10 °C.'];
  assert.equal(heatSentences(list, 'Lightning')[0], list[1]);
});

test('a comparison is not settled by one sentence that shares its words', async () => {
  const { isThin } = await import('../src/intents/factcheck.js');
  const w = ['https://en.wikipedia.org/wiki/Mount_Everest'];
  assert.ok(isThin({ claim: 'Mount Everest is taller than K2.', verdict: 'Mostly True', reasoning: 'x', sources: w }));
  assert.ok(!isThin({ claim: 'Canberra is the capital of Australia.', verdict: 'True', reasoning: 'x', sources: w }));
  assert.ok(!isThin({ claim: 'Goldfish have a three-second memory.', verdict: 'Mostly False', brief: 'False: Wikipedia, common misconceptions', reasoning: 'x', sources: w }));
  assert.ok(!isThin({ claim: 'Peru was higher than Chile.', verdict: 'True', reasoning: 'x', sources: ['https://data.worldbank.org/x'] }));
});

test('a False from an article on something the claim does not name is read again', async () => {
  const { isThin } = await import('../src/intents/factcheck.js');
  const { factual } = await import('../src/sources/wikipedia.js');
  const w = ['https://en.wikipedia.org/wiki/X'];
  const r = (claim, title) => ({ claim, verdict: 'False', brief: 'False', reasoning: `Wikipedia: "${title}" gives mercury where the claim has solar, sun (lead): "..."`, sources: w });
  assert.ok(isThin(r('All planets in the Solar System orbit the Sun.', 'Fictional planets of the Solar System')));
  assert.ok(!isThin(r('The Eiffel Tower is in Berlin.', 'Eiffel Tower')));
  assert.deepEqual(factual('planets orbit the Sun', ['Planet', 'Fictional planets of the Solar System', 'Mars in fiction']), ['Planet']);
  assert.equal(factual('Mars in science fiction', ['Mars in fiction']).length, 1);
});

test('a comparison of heights reads size rows and gets lengths in both units', async () => {
  const { sizeClaim, sizeRows, unitNote } = await import('../src/intents/llmverdict.js');
  const q = 'The Eiffel Tower is taller than the Statue of Liberty.';
  const { ownArticle } = await import('../src/intents/llmverdict.js');
  assert.ok(ownArticle('The Nile is longer than the Rhine.', 'Wikipedia: Rhine')); assert.ok(!ownArticle('The Nile is longer than the Rhine.', 'Wikipedia: List of rivers by age'));
  assert.ok(sizeClaim(q)); assert.ok(!sizeClaim('Venus is hotter than Mercury.'));
  const rows = sizeRows([['Feature | Imperial | Metric', 'Height of copper statue | 151 ft 1 in | 46 m', 'Foundation of pedestal (ground level) to tip of torch | 305 ft 1 in | 93 m', 'Index finger | 8 ft 1 in | 2.44 m', 'Weight | 225 t']]);
  assert.match(rows, /^Table: Foundation of pedestal .* 93 m ; Height of copper statue/); assert.doesNotMatch(rows, /finger|Weight/);
  const note = unitNote(q, [{ text: 'The tower is 330 metres (1,083 ft) tall.' }, { text: 'no figures here' }, { text: 'It is 305 feet tall and weighs 225 t over 400 m2.' }]);
  assert.match(note, /\[1\] 330 metres = 1,083 ft; 1,083 ft = 330 m/); assert.match(note, /\[3\] 305 feet = 93 m\b/); assert.doesNotMatch(note, /\[2\]|400/);
  assert.equal(unitNote('Venus is hotter than Mercury.', [{ text: '5 m' }]), '');
});
