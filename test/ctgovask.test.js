import test from 'node:test';
import assert from 'node:assert/strict';
import { findCondition } from '../src/parse.js';
import { pick, sayTrials, trialsAsked } from '../src/intents/ctgovask.js';
import { choose, comparesDesigns } from '../src/intents/designs.js';

test('the treatment and the condition are read apart', () => {
  const a = trialsAsked('Look up ClinicalTrials.gov trials testing CAR-T therapies in multiple myeloma.');
  assert.deepEqual([a.treatment, a.condition], ['CAR-T', 'multiple myeloma']);
  const b = trialsAsked('Which phase 3 trials are evaluating semaglutide in patients with heart failure?');
  assert.deepEqual([b.treatment, b.condition, b.phases], ['semaglutide', 'heart failure', [3]]);
  const c = trialsAsked('Find recruiting studies on ClinicalTrials.gov: trials of lecanemab for Alzheimer disease and list their phases');
  assert.deepEqual([c.treatment, c.condition, c.status], ['lecanemab', 'Alzheimer disease', 'recruiting']);
  for (const q of ['Status of NCT07163507 in ClinicalTrials.gov?', 'Phase III trials testing dupilumab in Germany', 'Did trials of aspirin in older adults show a benefit?', 'Recruiting trials for psoriasis in Spain']) assert.equal(trialsAsked(q), null, q);
});

test('late-phase trials on the condition lead, and the counts are stated', () => {
  const t = (id, x) => ({ id, title: 'Multiple myeloma study', status: 'recruiting', phase: 'phase 1', type: 'interventional', n: 50, sponsor: 'S', given: ['X'], results: false, ...x });
  const all = [t('A', {}), t('B', { phase: 'phase 3', n: 400 }), t('C', { title: 'Long-term follow-up in multiple myeloma', phase: 'phase 3' })];
  assert.equal(pick(all, 'multiple myeloma')[0].id, 'B');
  assert.match(sayTrials({ treatment: 'CAR-T', condition: 'multiple myeloma', phases: [], status: null }, { total: 3, trials: all }).text, /lists 3 studies.*By status: 3 recruiting/s);
  assert.match(sayTrials({ treatment: 'x', condition: 'y', phases: [], status: null }, { total: 0, trials: [] }).text, /lists no trial/);
});

test('an open-label study the question means is read and marked as retracted', () => {
  assert.ok(comparesDesigns('Did hydroxychloroquine work for COVID-19? Compare the open-label study, the hospital RCT and the postexposure prophylaxis RCT.'));
  const p = (pmid, title, cites) => ({ pmid, title, cites });
  const got = choose({ open: [p('1', 'RETRACTED: Drug for flu: an open-label non-randomized clinical trial', 3000)], prevent: [p('2', 'Drug as postexposure prophylaxis for flu', 900)], trial: [p('2', 'Drug as postexposure prophylaxis for flu', 900), p('3', 'Drug in hospitalized flu', 800)], cohort: [], both: [] }, ['flu']);
  assert.deepEqual(got.map((x) => x.pmid), ['1', '2', '3']);
  assert.match(got[0].role, /RETRACTED/);
});

test('a label sold under the generic name is the one read, not the brand', async () => {
  const { genericProduct } = await import('../src/intents/labelcheck.js');
  const { namedLabel } = await import('../src/sources/us.js');
  assert.equal(genericProduct('the official US FDA product label for losartan (Losartan Potassium): verify its generic name'), 'Losartan Potassium');
  assert.equal(genericProduct('the FDA label for omeprazole (Prilosec): verify its route'), null);
  const l = (brand, maker, date, generic = 'LOSARTAN POTASSIUM') => ({ effective_time: date, openfda: { brand_name: [brand], generic_name: [generic], manufacturer_name: [maker] } });
  const r = namedLabel([l('Losartan Potassium', 'Preferred Pharmaceuticals Inc.', '20261222'), l('Losartan potassium', 'Maker A', '20260301'), l('Losartan Potassium', 'Maker B', '20251001'), l('Losartan Potassium and Hydrochlorothiazide', 'Maker C', '20261201', 'LOSARTAN POTASSIUM AND HYDROCHLOROTHIAZIDE')], 'Losartan Potassium');
  assert.equal(r.best.openfda.manufacturer_name[0], 'Maker A');
  assert.deepEqual(r.others, [{ maker: 'Maker B', date: '2025-10-01' }]);
  assert.equal(r.dates.length, 3);
});

test('tight control is searched as intensive control, in the age asked about', async () => {
  const { evidenceTerms, oldAge, citedQueries } = await import('../src/intents/literature.js');
  const q = 'What do randomized trials show about whether tight blood pressure control reduces cardiovascular events in adults over 75?';
  const w = evidenceTerms(q);
  assert.ok(w.includes('intensive') && !w.includes('tight') && !w.includes('over'), w.join(' '));
  assert.ok(oldAge(q)); assert.ok(oldAge('statins in people aged 80 and older')); assert.ok(!oldAge('a fall of over 70% in cases')); assert.ok(!oldAge('statins in adults'));
  assert.ok(citedQueries(w, 2026, true).some((x) => /TITLE:elderly/.test(x))); assert.ok(!citedQueries(w, 2026).some((x) => /elderly/.test(x)));
});

test('a class of drugs is searched by its members, with one trial of each named first', async () => {
  const { classQuery, drugsIn, members, oneEach } = await import('../src/intents/drugclass.js');
  const drugs = members(trialsAsked("Find registered clinical studies evaluating amyloid antibodies for Alzheimer's disease.").treatment);
  assert.ok(drugs.length >= 10); assert.match(classQuery('amyloid antibodies', drugs), /^"amyloid antibodies" OR lecanemab OR BAN2401 OR/);
  assert.equal(members('lecanemab'), null); assert.equal(members('the PD-1 inhibitor nivolumab'), null); assert.equal(members('CAR-T'), null); assert.equal(members('statins')[0][0], 'atorvastatin');
  const t = (id, title, given) => ({ id, title, given, status: 'completed', phase: 'phase 3', type: 'interventional', n: 10, sponsor: 'S', results: false });
  const list = [t('1', 'Lymphatic surgery', ['Surgery', 'Lecanemab']), t('2', 'Early AD', ['Lecanemab', 'Placebo']), t('3', 'BAN2401 dose study', ['Placebo']), t('4', 'Donanemab', ['Donanemab'])];
  assert.deepEqual(oneEach(list, drugs).map((x) => x.id), ['2', '4', '3', '1']);
  assert.deepEqual(drugsIn(list[2], drugs), ['lecanemab']);
  const { text } = sayTrials({ treatment: 'amyloid antibodies', condition: "Alzheimer's disease", phases: [], status: null, drugs, words: 1 }, { total: 4, trials: list });
  assert.match(text, /By drug, .*: 3 lecanemab, 1 donanemab\. Searching the words "amyloid antibodies" alone finds 1,/);
});

test('a ClinicalTrials.gov search naming a condition and no treatment is read as one', () => {
  const a = trialsAsked('Search ClinicalTrials.gov for interventional trials in idiopathic pulmonary fibrosis.');
  assert.deepEqual([a.treatment, a.condition, a.type], [null, 'idiopathic pulmonary fibrosis', 'interventional']);
  const b = trialsAsked('Find recruiting phase 3 trials for cystic acne on ClinicalTrials.gov');
  assert.deepEqual([b.condition, b.phases, b.status], ['cystic acne', [3], 'recruiting']);
  assert.equal(trialsAsked('ClinicalTrials.gov studies in adults with gout').condition, 'gout');
  // without the register's name, or with a treatment, nothing changes
  assert.equal(trialsAsked('Interventional trials in gout'), null);
  assert.equal(trialsAsked('Look up ClinicalTrials.gov trials testing CAR-T therapies in multiple myeloma').treatment, 'CAR-T');
});

test('the answer for a condition alone speaks of no treatment searched', () => {
  const t = (id, given) => ({ id, title: 'Gout study', status: 'completed', phase: 'phase 3', type: 'interventional', n: 100, sponsor: 'S', given, results: false });
  const { text } = sayTrials({ treatment: null, condition: 'gout', phases: [], status: null, type: 'interventional' }, { total: 2, trials: [t('NCT1', ['Colchicine', 'Placebo']), t('NCT2', ['colchicine'])] });
  assert.match(text, /lists 2 interventional studies in "gout"/);
  assert.match(text, /Most often tested[^\n]*colchicine \(2\)\./);
  assert.doesNotMatch(text, /null|the treatment was searched/);
});

test('a condition after "for interventional trials in" is found', () => {
  assert.equal(findCondition('Search for interventional trials in idiopathic pulmonary fibrosis.'), 'idiopathic pulmonary fibrosis');
  assert.equal(findCondition('Phase III trials for psoriasis in Germany'), 'psoriasis');
});
