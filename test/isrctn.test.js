import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isrctnAnswer } from '../src/intents/isrctnlookup.js';
import { compareClaim, statCheck } from '../src/intents/statcheck.js';

const XML = `<allTrials totalCount="1"><fullTrial><trial lastUpdated="2024-10-21T00:00:00Z"><isrctn>12345678</isrctn><trialDescription><title>A test of X</title></trialDescription><participants><recruitmentCountries><country>England</country></recruitmentCountries><recruitmentStart>2024-11-17T00:00:00Z</recruitmentStart><recruitmentEnd>2025-11-17T00:00:00Z</recruitmentEnd></participants></trial><sponsor id="a"><organisation>Acme Ltd</organisation></sponsor></fullTrial></allTrials>`;
const withFetch = async (f, run) => { const real = globalThis.fetch; globalThis.fetch = f; try { await run(); } finally { globalThis.fetch = real; } };

test('a trial named by ISRCTN number is answered from its record', () => withFetch(async () => new Response(XML), async () => {
  const r = await isrctnAnswer('Where should I look up ISRCTN12345678: the EU CTIS or a UK registry? Report the title, sponsor and when it recruits.');
  assert.match(r.answer, /UK-based trial registry/); assert.match(r.answer, /"A test of X"/); assert.match(r.answer, /sponsor Acme Ltd/); assert.match(r.answer, /2024-11-17 to 2025-11-17/);
  assert.match((await isrctnAnswer('Who sponsors ISRCTN87654321?')).answer, /no record under this number/);
}));

test('with ISRCTN down the register is still named and nothing is made up', () => withFetch(async () => new Response('', { status: 503 }), async () => {
  const r = await isrctnAnswer('Where should I look up ISRCTN11112222: the EU CTIS or a UK registry? Report the sponsor.');
  assert.match(r.answer, /not in the EU's CTIS/); assert.match(r.answer, /could not be read/); assert.match(r.partial, /ISRCTN/);
}));

test('two countries compared in one year', async () => {
  assert.equal(compareClaim('CO2 emissions per capita were lower in India than in China in 2018.').indicator, 'EN.GHG.CO2.PC.CE.AR5');
  assert.equal(compareClaim('The adolescent fertility rate in Niger was higher than in Chad in 2015.').indicator, 'SP.ADO.TFRT');
  assert.equal(compareClaim('Fertility rate in Peru was not lower than in Chile in 2000.'), null);
  assert.equal(compareClaim('Fertility rate in Peru was twice higher than in Chile in 2000.'), null);
  await withFetch(async (u) => new Response(JSON.stringify(/indicator/.test(String(u))
    ? [{ lastupdated: '2026-01-01' }, [{ date: '2000', value: /IRN/.test(String(u)) ? 1.999 : 4.217, indicator: { value: 'Fertility rate' } }]]
    : [{}, [{ id: 'IRN', name: 'Iran, Islamic Rep.' }, { id: 'FSM', name: 'Micronesia, Fed. Sts.' }]])), async () => {
    const c = await statCheck('The fertility rate in Iran, Islamic Rep. was lower than in Micronesia, Fed. Sts. in 2000.');
    assert.equal(c.verdict, 'True'); assert.match(c.reasoning, /1\.999 in Iran, Islamic Rep\., lower than 4\.217/);
    assert.equal((await statCheck('In 2000, the fertility rate in Iran was higher than in Micronesia, Fed. Sts.')).verdict, 'False');
    assert.equal(await statCheck('In 2000 Iran, Islamic Rep. and Micronesia, Fed. Sts. had a higher fertility rate than others.'), null);
  });
});

test('one kind of a disease is not another', async () => {
  const { coverage } = await import('../src/intents/coverage.js');
  const label = 'Metformin is indicated to improve glycemic control in adults with type 2 diabetes mellitus. Not for type 1 diabetes.';
  assert.equal(coverage('the treatment of type 1 diabetes', label).covered, false);
  assert.equal(coverage('the treatment of type 2 diabetes', label).covered, true);
  assert.equal(coverage('type 2 diabetes', 'for adults with type 1 or type 2 diabetes mellitus').covered, true);
  assert.equal(coverage('chronic hepatitis C', 'treatment of chronic hepatitis B virus infection').covered, false);
});

test('a summary citing a paper by DOI is kept', async () => {
  const { usableSummary } = await import('../src/intents/literature.js');
  assert.equal(usableSummary('{"answer": "Vitamin D did not lower fractures (DOI 10.1/x)."}', new Set(['35939577']), { '10.1/x': '35939577' }), 'Vitamin D did not lower fractures (PMID 35939577).');
  assert.equal(usableSummary('{"answer": "Vitamin D did not lower fractures (DOI 10.1/y)."}', new Set(['35939577']), { '10.1/x': '35939577' }), null);
});
