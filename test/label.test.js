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
