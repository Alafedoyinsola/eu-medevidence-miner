import test from 'node:test';
import assert from 'node:assert/strict';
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
