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
