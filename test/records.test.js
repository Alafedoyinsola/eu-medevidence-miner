import test from 'node:test';
import assert from 'node:assert/strict';
import { heldRecords } from '../src/intents/background.js';
import { closest } from '../src/intents/llmverdict.js';

test('records an agency holds: the agency, the topic and the place are told apart', () => {
  assert.deepEqual(heldRecords('Analyze the Geological Survey of Queensland (GSQ) gold production records for the Hodgkinson Goldfield.'),
    { keeper: 'Geological Survey of Queensland', topic: 'gold production', subject: 'Hodgkinson Goldfield' });
  assert.equal(heldRecords('Evaluate the World Health Organization malaria estimates for Nigeria.').subject, 'Nigeria');
});

test('records an agency holds: other questions are left alone', () => {
  for (const q of ['Analyze the data on sleep and memory', 'What do reports of the Loch Ness Monster say?', 'What is the Geological Survey of Queensland?', 'Provide a research synthesis on data availability in rollups.']) assert.equal(heldRecords(q), null, q);
});

test('a question on production picks the sentences with output figures', () => {
  const said = closest(['The field was proclaimed on 15 June 1876 by the government.', 'It yielded 655 ounces of gold in 1891.', 'The road to the field was poor.'], 'gold production of the field', 'General Grant Mine', ['ounces', 'yielded', 'production'], 1);
  assert.equal(said[0], 'It yielded 655 ounces of gold in 1891.');
});
