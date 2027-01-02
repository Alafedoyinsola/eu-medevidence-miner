import assert from 'node:assert/strict';
import { test } from 'node:test';
import { judgeArticle, matchMyth, names, parseGeneral } from '../src/intents/general.js';

const PARIS = 'Paris is the capital and largest city of France, with an estimated population of 2 million.\nThe city is a major railway hub.';
const TORONTO = 'Toronto is the most populous city in Canada and the capital city of the Canadian province of Ontario.';
const AUSTRALIA = 'Australia is a country in the Southern Hemisphere.\nCanberra is the capital of Australia, and Sydney is its largest city.';
const HAMLET = 'Hamlet is a tragedy written by William Shakespeare sometime between 1599 and 1601.';
const TITANIC = 'RMS Titanic was a British ocean liner that sank in the North Atlantic Ocean on 15 April 1912 after striking an iceberg.';
const CRATER = 'Mars is the fourth planet from the Sun.\nThe basin would be the largest impact crater in the Solar System.';

test('names are capitalised words after the first; possessives dropped', () => {
  assert.deepEqual(names("The Eiffel Tower is in Berlin"), ['eiffel', 'tower', 'berlin']);
  assert.deepEqual(names("Charles Dickens's novel"), ['dicken']); // stemmed, like every term
});

test('a lead sentence stating every part of the claim supports it', () => {
  const j = judgeArticle(parseGeneral('Paris is the capital of France'), 'Paris', PARIS);
  assert.equal(j.support.cov, 1);
  assert.equal(j.support.lead, true);
  // passive voice: "written by" reverses the claim's order and still supports it
  assert.ok(judgeArticle(parseGeneral('William Shakespeare wrote Hamlet'), 'Hamlet', HAMLET).support);
});

test('the relation must apply to the claimed value, in order', () => {
  // "Canada ... capital of Ontario" is not "capital of Canada"
  assert.equal(judgeArticle(parseGeneral('Toronto is the capital of Canada'), 'Toronto', TORONTO)?.support ?? null, null);
  // three of four words ("largest ... Solar System", but a crater) is not support for a short claim
  assert.equal(judgeArticle(parseGeneral('Mars is the largest planet in the Solar System'), 'Mars', CRATER)?.support ?? null, null);
});

test('another value beside the same relation contradicts', () => {
  const syd = judgeArticle(parseGeneral('Sydney is the capital of Australia'), 'Australia', AUSTRALIA);
  assert.equal(syd?.support ?? null, null);
  const t = judgeArticle(parseGeneral('The Titanic sank in 1915'), 'Titanic', TITANIC);
  assert.deepEqual(t.contra.other, ['1912']);
  // a passive "written by X" puts the rival author where an active claim has its own
  assert.ok(judgeArticle(parseGeneral('Charles Dickens wrote Hamlet'), 'Hamlet', HAMLET)?.contra);
});

test('myth entries: a claim on the topic states the myth unless it denies a negated correction', () => {
  const entries = [
    { text: 'Sugar does not cause hyperactivity in children. Double-blind trials show no difference.', page: 'p', url: 'u' },
    { text: 'Lightning can, and often does, strike the same place twice.', page: 'p', url: 'u' },
    { text: 'The signing of the Declaration of Independence did not occur on 4 July 1776.', page: 'p', url: 'u' },
  ];
  assert.ok(matchMyth(parseGeneral('Sugar causes hyperactivity in children'), entries).text.startsWith('Sugar'));
  assert.ok(matchMyth(parseGeneral('Lightning never strikes the same place twice'), entries).text.startsWith('Lightning'));
  // the entry corrects a date the claim does not give
  assert.equal(matchMyth(parseGeneral('The Declaration of Independence was signed in 1776'), entries), null);
});

test('a release claim is judged on the very work it names', async () => {
  const { releaseClaim, fitsRelease } = await import('../src/sources/wikipedia.js');
  assert.deepEqual(releaseClaim('Get Closer by Keith Urban was released by Capitol Nashville in 2010.'), { work: 'Get Closer', artist: 'Keith Urban', label: 'Capitol Nashville' });
  assert.deepEqual(releaseClaim('Keith Urban was released by Capitol Nashville in 2011.'), { work: 'Keith Urban', artist: null, label: 'Capitol Nashville' });
  assert.deepEqual(releaseClaim('Abbey Road was released in 1975.'), { work: 'Abbey Road', artist: null, label: null });
  assert.equal(releaseClaim('Nelson Mandela was released from prison in 1990.'), null);
  assert.equal(fitsRelease('The iPhone was released by Apple in 2007.', 'iPhone', ''), true);
  assert.equal(releaseClaim('Canberra is the capital of Australia.'), null);
  const c = 'Get Closer by Keith Urban was released by Capitol Nashville in 2010.';
  assert.equal(fitsRelease(c, 'Get Close', 'Get Close is an album by the Pretenders released in 1986.'), false);
  assert.equal(fitsRelease(c, 'Get Closer', 'Get Closer is an album by Linda Ronstadt.'), false);
  assert.equal(fitsRelease(c, 'Get Closer (Keith Urban album)', 'Get Closer is an album by Keith Urban.'), true);
  assert.equal(fitsRelease('Canberra is the capital of Australia.', 'Sydney', ''), true);
});

test('a release verdict does not claim that nothing else was released', async () => {
  const { withoutAbsence } = await import('../src/intents/llmverdict.js');
  assert.equal(withoutAbsence('Keith Urban was released by Capitol Nashville in 2011.', 'False; it came out on 19 October 1999. No evidence shows a 2011 release for him.'), 'False; it came out on 19 October 1999.');
  const other = 'The claim is false. No evidence links vaccines to autism.';
  assert.equal(withoutAbsence('Vaccines cause autism.', other), other);
});

test('an everyday question is not answered with trials, and the brief gives the answer', async () => {
  const { answerBrief, everyday } = await import('../src/intents/trials.js');
  const no = { health: false, trialQuestion: false, wantsEvidence: false };
  assert.equal(everyday('What is the chemical symbol for gold?', no), true);
  assert.equal(everyday('In which year did the Titanic sink?', no), true);
  for (const q of ['gold', 'psoriasis in Germany', 'Which drugs treat gout?']) assert.equal(everyday(q, no), false);
  assert.equal(everyday('What is gout?', { ...no, health: true }), false);
  assert.equal(everyday('Which trials test gold?', { ...no, trialQuestion: true }), false);
  assert.equal(answerBrief('The largest moon of Jupiter is Ganymede [1][2]. The moons are listed [2].'), 'The largest moon of Jupiter is Ganymede.');
  assert.ok(answerBrief("Titan's atmosphere is mostly nitrogen, about 94.2% of its lower atmosphere [1]. Sources: [1] x").startsWith("Titan's atmosphere is mostly nitrogen, about 94.2%"));
});
