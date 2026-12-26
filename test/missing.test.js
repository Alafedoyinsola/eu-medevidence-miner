import test from 'node:test';
import assert from 'node:assert/strict';
import { missingAnswer, pointsAtNothing } from '../src/intents/missing.js';

test('a question about a document that was not supplied says so', () => {
  const q = 'what author name is written before the bracketed identifiers in the first author entry of that release?';
  assert.equal(pointsAtNothing(q), 'that release');
  assert.match(missingAnswer(q).answer, /cannot be answered as asked.*"that release"/);
});

test('a question that names something to look for is searched as before', () => {
  for (const q of [
    'What was the main finding of the Women\'s Health Initiative in that report?',
    'What does this article say about metformin? https://example.org/a',
    'What is the sample size in this abstract: 240 adults were randomised?',
    'When was the paper on aspirin and stroke published?',
    'Which drugs lower blood pressure in older adults?',
  ]) assert.equal(missingAnswer(q), null, q);
});
