import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkedAnswer, choose, comparesDesigns, planOf, reading, searches } from '../src/intents/designs.js';
import { evidenceTerms } from '../src/intents/literature.js';

const Q = 'Did observational and randomised evidence agree on postmenopausal oestrogen plus progestin and heart disease? Support your answer with identifiers (DOI, PMID or NCT ID) and say how designs and findings differ.';

test('a question setting observational against randomised evidence is recognised', () => {
  assert.ok(comparesDesigns(Q));
  assert.ok(comparesDesigns('Why do cohort studies and randomized trials of vitamin E and coronary disease conflict?'));
  for (const q of ['Does metformin reduce mortality in type 2 diabetes?', 'What do cohort studies show on coffee and diabetes?', 'Which randomised trials of semaglutide are recruiting?', 'Compare observational and randomised designs in economics']) assert.ok(!comparesDesigns(q), q);
});

test('how to answer is not searched for', () => {
  assert.deepEqual(evidenceTerms(Q), ['postmenopausal', 'oestrogen', 'plus', 'progestin', 'heart', 'disease']);
});

test('search words are read from the reply and used in all three searches', () => {
  const p = planOf('{"exposure":["Estrogen plus progestin","hormone therapy"],"outcome":["coronary heart disease"]}');
  assert.deepEqual(p, { exposure: ['estrogen plus progestin', 'hormone therapy'], outcome: ['coronary heart disease'], condition: [] });
  assert.match(searches(p).trial, /TITLE:"hormone therapy".*Randomized Controlled Trial/);
  assert.equal(planOf('no'), null);
  assert.equal(planOf('{"exposure":["x y"]}'), null);
});

test('trials and cohorts are both read, without design papers or repeats', () => {
  const t = [{ pmid: '1', title: 'Design of the trial', cites: 9000 }, { pmid: '2', title: 'Estrogen and coronary heart disease', cites: 1000 }];
  const c = [{ pmid: '2', title: 'Estrogen and coronary heart disease', cites: 1000 }, { pmid: '3', title: 'A prospective study', cites: 600 }];
  assert.deepEqual(choose({ trial: t, cohort: c, both: [] }, ['coronary heart disease']).map((p) => [p.pmid, p.role]), [['2', 'randomised trial'], ['3', 'observational study']]);
});

test('an answer may cite only papers it was given and figures they state', () => {
  const papers = [{ pmid: '12117397', abstract: 'CHD hazard ratio 1.29 (1.02-1.63)' }, { pmid: '11119394', abstract: 'relative risk 0.61' }];
  const say = (x) => JSON.stringify({ answer: `${x} ${'They did not agree on coronary heart disease. '.repeat(4)}` });
  assert.ok(checkedAnswer(say('HR 1.29 [PMID 12117397], RR 0.61 [PMID 11119394].'), papers));
  assert.equal(checkedAnswer(say('HR 1.31 [PMID 12117397], RR 0.61 [PMID 11119394].'), papers), null);
  // a wrong figure later on costs its own sentence, not the answer
  const later = checkedAnswer(JSON.stringify({ answer: `They did not agree on heart disease. The trial found HR 1.29 [PMID 12117397]. The cohort found RR 0.61 [PMID 11119394]. Another found 0.44 [PMID 11119394]. ${'The designs differed. '.repeat(5)}` }), papers);
  assert.ok(later.includes('1.29') && !later.includes('0.44'));
  assert.equal(checkedAnswer(say('HR 1.29 [PMID 12117398], RR 0.61 [PMID 11119394].'), papers), null);
});

test('a shortened abstract keeps the result on the outcome asked about before results on others', () => {
  const abstract = `Objective: to test it. Design: blinded trial. Setting: clinics. ${'Background detail follows here. '.repeat(20)}The primary outcome did not differ (relative hazard 0.99). ${'More detail here. '.repeat(30)}Total mortality did not differ (relative hazard 1.08). It did not help. Do not start it.`;
  const r = reading({ abstract }, ['heart disease'], 260);
  assert.ok(r.includes('0.99') && r.endsWith('Do not start it.') && r.length <= 260);
});

test('a named disease is what the studies must be on, not each outcome', () => {
  const q = searches({ exposure: ['hydroxychloroquine'], outcome: ['mortality'], condition: ['covid-19'] });
  assert.match(q.trial, /covid-19/);
  assert.doesNotMatch(q.trial, /mortality/);
});
