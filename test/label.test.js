import assert from 'node:assert/strict';
import { test } from 'node:test';
import { extraFields } from '../src/intents/factcheck.js';
import { hintedSubjects, labelSubjects } from '../src/intents/labelcheck.js';

const BARE = 'confirm the US FDA label generic name, route of administration, labeler, effective date, and primary labeled indication.';

test('a label request that names no drug has no subject of its own', () => {
  assert.deepEqual(labelSubjects(BARE), []);
});

test('fields other than the claim are kept, the claim itself is not', () => {
  assert.deepEqual(extraFields({ claim: BARE, drug: 'ibuprofen', empty: '' }), { drug: 'ibuprofen' });
  assert.deepEqual(extraFields({ query: BARE }), {});
  assert.deepEqual(extraFields({ claim: 'x', query: 'y' }), { query: 'y' });
});

test('a drug is taken from a naming field, not from unrelated ones', () => {
  assert.deepEqual(hintedSubjects({ drug_name: 'ibuprofen' }), ['ibuprofen']);
  assert.deepEqual(hintedSubjects({ context: 'FDA label for omeprazole: verify its route' }), ['omeprazole']);
  assert.deepEqual(hintedSubjects({ request_id: 'abc', limit: '5' }), []);
});

import { labelSubjects as subjectsDash } from '../src/intents/labelcheck.js';
test('a drug name followed by a dash is read', () => {
  assert.deepEqual(subjectsDash('Check the official FDA label for warfarin — verify its route and boxed warning.'), ['warfarin']);
  assert.deepEqual(subjectsDash('Check the FDA label for metformin - confirm the labeler.'), ['metformin']);
});

import { BOXED_CLAIM, boxedCheck, boxedSubject } from '../src/intents/labelcheck.js';
test('a boxed warning question is answered from the label with the set id given', async () => {
  const id = '11111111-2222-3333-4444-555555555555';
  assert.equal(boxedSubject(`Does the current US FDA prescribing label for clozapine (set_id ${id}, ORAL) carry a black-box warning as of 2026-12-19?`), 'clozapine');
  assert.equal(boxedSubject('Clozapine carries a boxed warning for neutropenia.'), 'Clozapine');
  assert.ok(BOXED_CLAIM.test('a black-box warning')); assert.ok(!BOXED_CLAIM.test('a boxed set of warnings'));
  const real = globalThis.fetch;
  let boxed = ['WARNING: SEVERE NEUTROPENIA Clozapine can cause severe neutropenia.'];
  globalThis.fetch = async () => new Response(JSON.stringify({ results: [{ set_id: id, effective_time: '20260101', boxed_warning: boxed, openfda: { brand_name: ['Clozapine'], generic_name: ['CLOZAPINE'], route: ['ORAL'] } }] }));
  try {
    const a = await boxedCheck(`Does the label for clozapine (set_id ${id}) carry a black-box warning?`);
    assert.equal(a.verdict, 'True'); assert.match(a.reasoning, /SEVERE NEUTROPENIA/); assert.match(a.sources[0], new RegExp(id));
    assert.equal((await boxedCheck(`The label for clozapine (set_id ${id}) does not carry a black-box warning.`)).verdict, 'False');
    assert.equal(await boxedCheck(`The label for clozapine (set_id ${id}) carries a boxed warning for lactic acidosis.`), null);
    assert.equal(await boxedCheck(`The label for metformin (set_id ${id}) carries a boxed warning.`), null);
    boxed = undefined;
    const id2 = id.replace(/^1/, '2');
    assert.equal((await boxedCheck(`The label for clozapine (set_id ${id2}) carries a boxed warning.`)).verdict, 'False');
  } finally { globalThis.fetch = real; }
});

test('a label said to omit a boxed warning is checked, by its date when one is given', async () => {
  assert.equal(boxedSubject('Oral warfarin sodium label (20250617) omits any bleeding boxed warning.'), 'warfarin sodium');
  assert.equal(boxedSubject('The FDA label for warfarin is missing a boxed warning.'), 'warfarin');
  const asked = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (u) => { asked.push(String(u)); return new Response(JSON.stringify({ results: [{ set_id: 'x', effective_time: '20250617', boxed_warning: ['WARNING: BLEEDING RISK Warfarin can cause major or fatal bleeding.'], openfda: { brand_name: ['Warfarin Sodium'], generic_name: ['WARFARIN SODIUM'] } }] })); };
  try {
    assert.equal((await boxedCheck('Oral warfarin sodium label (20250617) omits any bleeding boxed warning.')).verdict, 'False');
    assert.match(asked[0], /effective_time:20250617/);
    assert.equal((await boxedCheck('The warfarin sodium label carries a bleeding boxed warning.')).verdict, 'True');
    assert.equal((await boxedCheck('The warfarin sodium label does not omit a boxed warning.')).verdict, 'True');
    assert.equal((await boxedCheck('The warfarin sodium label lacks an FDA boxed warning.')).verdict, 'False');
    assert.equal(await boxedCheck('The warfarin sodium label carries a lactic acidosis boxed warning.'), null);
  } finally { globalThis.fetch = real; }
});
