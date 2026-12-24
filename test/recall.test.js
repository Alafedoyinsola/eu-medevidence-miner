import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nctIds } from '../src/sources/ctgov.js';
import { recallNumbers } from '../src/sources/fdarecall.js';
import { RECALL_REQUEST, statedRecall } from '../src/intents/recallcheck.js';
import { NCT_QUESTION, studySentence } from '../src/intents/nctlookup.js';

test('recall numbers are read from a request', () => {
  const q = 'Pharmacovigilance recall verification for US FDA enforcement record D-0196-2027: verify the recalling firm.';
  assert.ok(RECALL_REQUEST.test(q));
  assert.deepEqual(recallNumbers(q), ['D-0196-2027']);
  assert.deepEqual(recallNumbers('recalls z-1234-2025 and F-0012-2026'), ['Z-1234-2025', 'F-0012-2026']);
  assert.ok(!RECALL_REQUEST.test('Covid-19 cases rose in 2026'));
});

test('a stated class, status and date are read; a request that only names fields states none', () => {
  assert.deepEqual(statedRecall('verify the recalling firm, recall classification, report date, status, and stated reason'), { classification: null, status: null, dates: [] });
  assert.deepEqual(statedRecall('D-0196-2027 is a class 2 recall, completed, reported December 9, 2026'), { classification: 'Class II', status: 'Completed', dates: ['2026-12-09'] });
  assert.deepEqual(statedRecall('Class III recall reported 2026-11-10'), { classification: 'Class III', status: null, dates: ['2026-11-10'] });
});

test('NCT numbers are read from a question', () => {
  const q = 'Verify `NCT02366663` outcome in ClinicalTrials.gov v2: enrollment count, phase, and `whyStopped` note.';
  assert.ok(NCT_QUESTION.test(q));
  assert.deepEqual(nctIds(q), ['NCT02366663']);
  assert.deepEqual(nctIds('nct04368728 vs NCT0436872'), ['NCT04368728']);
});

test('a study answer puts the asked-for fields first', () => {
  const s = { id: 'NCT02366663', title: 'BEAM vs Zevalin/BEAM', status: 'terminated', why_stopped: 'Withdrawal of sponsor support', phases: ['phase 3'], enrollment: 3, enrollment_type: 'actual', sponsor: 'City of Hope Medical Center', conditions: ['DLBCL'], interventions: [], primary_outcomes: ['Progression-free survival'], has_results: false };
  const a = studySentence(s, 'Verify NCT02366663 outcome: enrollment count, phase, and whyStopped note.');
  assert.match(a, /^NCT02366663 \("BEAM vs Zevalin\/BEAM"\): enrollment 3 participants \(actual\); phase 3; overall status terminated; why stopped: "Withdrawal of sponsor support"/);
  const b = studySentence(s, 'Who sponsors NCT02366663 and what is its primary outcome?');
  assert.match(b, /^NCT02366663 \("[^"]+"\): lead sponsor City of Hope Medical Center; primary outcome "Progression-free survival"; results not posted; enrollment/);
});

test('an observational study has no phase to state, and its design is given', async () => {
  const { studySentence } = await import('../src/intents/nctlookup.js');
  const s = { id: 'NCT00000001', title: 'A cohort', status: 'recruiting', phases: [], study_type: 'observational', model: 'cohort', perspective: 'prospective', enrollment: 50, enrollment_type: 'estimated', conditions: [], interventions: [], primary_outcomes: [] };
  const t = studySentence(s, 'phase and study type/design of NCT00000001');
  assert.match(t, /phase not applicable \(observational study\)/);
  assert.match(t, /observational, prospective, cohort/);
});
