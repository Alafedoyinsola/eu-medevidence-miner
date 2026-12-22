import { test } from 'node:test';
import assert from 'node:assert/strict';
import { asksForEvidence, evidenceTerms, topicOf } from '../src/intents/literature.js';
import { parseTrialQuestion } from '../src/parse.js';

test('answering instructions are removed from the topic', () => {
  const q = 'What is the evidence on whether daily aspirin prevents heart attacks? Please cite the PMIDs. Keep it short.';
  assert.equal(topicOf(q), 'daily aspirin prevents heart attacks?');
});

test('search words keep the subject and drop question words', () => {
  assert.deepEqual(evidenceTerms('Does vitamin D supplementation reduce fractures in older adults?'), ['vitamin d', 'supplementation', 'fractures', 'older']);
  assert.deepEqual(evidenceTerms('Is there evidence that zinc shortens the common cold?'), ['zinc', 'shortens', 'common', 'cold']);
});

test('evidence questions and registry questions are told apart', () => {
  assert.ok(asksForEvidence('Does acupuncture reduce migraine frequency?'));
  assert.ok(asksForEvidence('What do meta-analyses show about metformin and cancer incidence?'));
  assert.ok(!asksForEvidence('Find registered phase III trials for psoriasis in Germany'));
  assert.ok(!asksForEvidence('Which trials are recruiting for asthma in Spain?'));
  assert.ok(!asksForEvidence('Who won the 2018 World Cup?'));
});

test('the trial condition is read from the topic, not the instructions', () => {
  const q = topicOf('What is the evidence-based answer regarding whether yoga improves back pain? Include the study identifiers.');
  assert.equal(parseTrialQuestion(q).condition, 'yoga improves back pain');
});
