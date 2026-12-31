import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseEffectClaim, scoreConclusion, scoreSentence, verdictFrom } from '../src/intents/evidence.js';
import { fdaSubject } from '../src/intents/fdacheck.js';

test('reads subject, verb family, object and negation from effect claims', () => {
  const a = parseEffectClaim('Vitamin C prevents the common cold');
  assert.equal(a.subject, 'Vitamin C');
  assert.equal(a.family, 'prevent');
  assert.equal(a.object, 'common cold');
  assert.equal(a.negated, false);

  const b = parseEffectClaim('Vaccines do not cause autism');
  assert.equal(b.family, 'cause');
  assert.equal(b.negated, true);
  assert.equal(b.subject, 'Vaccines');

  const c = parseEffectClaim('Aspirin reduces the risk of a second heart attack');
  assert.equal(c.family, 'prevent');
  assert.deepEqual(c.objectTerms, ['myocardial', 'infarction']);

  assert.equal(parseEffectClaim('There is no evidence that fluoride causes cancer').negated, true);
  assert.equal(parseEffectClaim('Homeopathy cures cancer').absolute, true);
  assert.equal(parseEffectClaim('The Eiffel Tower is located in Berlin'), null);
});

test('null findings are never read as support', () => {
  assert.equal(scoreSentence('Vitamin C was not effective in reducing the incidence of colds.', 'prevent'), -1);
  assert.equal(scoreSentence('There was no significant difference in mortality.', 'treat'), -1);
  assert.equal(scoreSentence('Exercise significantly reduced depressive symptoms.', 'change'), 1);
  assert.equal(scoreSentence('Zinc may shorten the duration of colds.', 'change'), 0.5);
  assert.equal(scoreSentence('Vaccines are not associated with autism.', 'cause'), -1);
});

test('a shorter illness is not prevention, and other harms are not the claimed one', () => {
  const prevent = parseEffectClaim('Vitamin C prevents the common cold');
  assert.equal(scoreConclusion('Vitamin C reduces the duration of colds.', prevent), null);
  assert.equal(scoreConclusion('Vitamin C failed to reduce the incidence of colds.', prevent).score, -1);
  const cause = parseEffectClaim('MMR vaccine causes autism');
  assert.equal(scoreConclusion('MMR vaccination is associated with febrile seizures.', cause), null);
});

test('verdicts: weak evidence never gives a flat True or False, absolute claims are Misleading', () => {
  assert.equal(verdictFrom([1, 1, 1], { negated: false, absolute: false, strong: true }), 'True');
  assert.equal(verdictFrom([1], { negated: false, absolute: false, strong: false }), 'Mostly True');
  assert.equal(verdictFrom([-1, -1], { negated: false, absolute: false, strong: true }), 'False');
  assert.equal(verdictFrom([-1, -1], { negated: true, absolute: false, strong: true }), 'True');
  assert.equal(verdictFrom([1, -1], { negated: false, absolute: false, strong: true }), 'Mixed');
  assert.equal(verdictFrom([1, 1], { negated: false, absolute: true, strong: true }), 'Misleading');
});

test('reads the medicine from FDA claims', () => {
  assert.equal(fdaSubject('Ozempic was approved by the FDA in 2017'), 'Ozempic');
  assert.equal(fdaSubject("The FDA approved Leqembi for Alzheimer's disease"), 'Leqembi');
  assert.equal(fdaSubject('The FDA has not approved ivermectin for COVID-19'), 'ivermectin');
});

test('raised exponents are written out before the tags are removed', async () => {
  const { powers } = await import('../src/sources/powers.js');
  assert.equal(powers('declines 5.5 × 10<sup>14</sup> kcal, p = 2&nbsp;×&nbsp;10<sup>−5</sup>, 3 m<sup>2</sup>'), 'declines 5.5 × 10^14 kcal, p = 2&nbsp;×&nbsp;10^-5, 3 m<sup>2</sup>');
});

test('a designation such as SHA-256 is looked up also as the first word of a claim', async () => {
  const { designations } = await import('../src/intents/llmverdict.js');
  assert.deepEqual(designations('SHA-256 produces a 256-bit (32-byte / 64 hex character) digest.'), ['SHA-256']);
  assert.deepEqual(designations('IPv6 addresses are 128 bits long'), ['IPv6']);
  for (const c of ['In 2019 the USA won 3 medals', 'Water boils at 100 C', 'Canberra has 450,000 people']) assert.deepEqual(designations(c), []);
});

test('what a theory is used for and what confirmed it is read beside why it matters', async () => {
  const { usesOf } = await import('../src/intents/llmverdict.js');
  const gps = 'Global positioning systems such as GPS must account for all of the relativistic effects in order to work with precision.';
  assert.deepEqual(usesOf(['Einstein wrote it in Berlin.', gps, 'The predicted deflection of light was confirmed by the 1919 expedition.']), ['The predicted deflection of light was confirmed by the 1919 expedition.', gps]);
  assert.deepEqual(usesOf(['The term was used by the scribes to refer to the larger document.', 'In 1253, Henry confirmed the charters once again in exchange for taxation.']), []);
});
