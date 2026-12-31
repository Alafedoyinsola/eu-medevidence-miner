import test from 'node:test';
import assert from 'node:assert/strict';
import { gsqSite, metals, sayRecord } from '../src/sources/gsq.js';
import { currencyClaim } from '../src/intents/llmverdict.js';

test('a Queensland mine site is read by its number and no production is made up', () => {
  assert.equal(gsqSite('What does the Geological Survey of Queensland record for gold production at GSQ site 38800? Cite the record.'), '38800');
  assert.equal(gsqSite('What happened at site 38800 in Texas?'), null);
  assert.equal(metals('Au(vs), Ag'), 'gold (very small), silver');
  const a = sayRecord({ site_no: 38800, occur_name: 'CONTEST', site_locality: '1.7 KM SSW OF CHARTERS TOWERS', mine_status: 'ABANDONED MINE', main_commodity: 'GOLD', main_occur_size: 'VERY SMALL', main_occur_size_def: '<0.5 TONNES', all_commodities: 'Au(vs)', layer: 'Historical workings', url: 'https://x' }, 'gold production at site 38800');
  assert.match(a, /"CONTEST", status abandoned mine, located 1\.7 km SSW of Charters Towers\./);
  assert.match(a, /gold occurrence is very small \(<0\.5 tonnes\)/);
  assert.match(a, /no produced amount/);
});
test('a claim on the money of a country names both', () => {
  assert.deepEqual(currencyClaim('Moldova has Chișinău as its capital and uses the Seychellois rupee.'), { money: 'Seychellois rupee', country: 'Moldova' });
  assert.equal(currencyClaim('The Indian rupee fell in 2020'), null);
  assert.equal(currencyClaim('Paris uses the metro'), null);
});
