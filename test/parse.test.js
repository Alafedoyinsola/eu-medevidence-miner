import assert from 'node:assert/strict';
import { test } from 'node:test';
import { countryMatches, parseTrialQuestion, phasesIn } from '../src/parse.js';
import { readFields } from '../src/intents/label.js';

test('reads condition, countries, phases and status from a trial question', () => {
  assert.deepEqual(parseTrialQuestion('Find registered phase II and III trials for type 2 diabetes in the UK and Germany'),
    { condition: 'type 2 diabetes', countries: ['Germany', 'United Kingdom'], phases: [2, 3], status: null });
  assert.deepEqual(parseTrialQuestion('Recruiting phase 3 trials of semaglutide in Poland'),
    { condition: 'semaglutide', countries: ['Poland'], phases: [3], status: 'recruiting' });
  assert.deepEqual(parseTrialQuestion('phase 1-3 studies on non-small cell lung cancer in the EU').phases, [1, 2, 3]);
  assert.deepEqual(parseTrialQuestion('phase 1-3 studies on non-small cell lung cancer in the EU').countries, ['*EU']);
  assert.equal(parseTrialQuestion('Which ongoing trials for Duchenne muscular dystrophy are there in France?').status, 'ongoing');
});

test('two-letter words are not read as countries', () => {
  assert.deepEqual(parseTrialQuestion('Is there any trial in children for asthma? no idea').countries, []);
});

test('registry phase labels', () => {
  assert.deepEqual(phasesIn('Therapeutic confirmatory  (Phase III)'), [3]);
  assert.deepEqual(phasesIn('Phase II/III'), [2, 3]);
  assert.deepEqual(phasesIn('Phase I and Phase II (Integrated)'), [1, 2]);
  assert.deepEqual(phasesIn('Not Applicable'), []);
});

test('UK nations count as the United Kingdom, EU excludes the UK', () => {
  assert.ok(countryMatches('England', ['United Kingdom']));
  assert.ok(countryMatches('Czech Republic', ['Czechia']));
  assert.ok(countryMatches('Germany', ['*EU']));
  assert.ok(!countryMatches('England', ['*EU']));
});

test('label fields', () => {
  assert.deepEqual(readFields('indications, contraindications, boxed warning, authorisation status'), ['indications', 'contraindications', 'warnings', 'status']);
  assert.deepEqual(readFields(''), ['indications', 'contraindications', 'warnings', 'status']);
});

test('a linking verb or register name is not part of the condition', () => {
  assert.equal(parseTrialQuestion('Which trials for psoriasis are in CTIS in Germany?').condition, 'psoriasis');
  assert.equal(parseTrialQuestion('trials for multiple sclerosis registered in ISRCTN').condition, 'multiple sclerosis');
});

test('EU trial numbers are recognised in a question', async () => {
  const { EUCT_QUESTION } = await import('../src/intents/euctlookup.js');
  assert.ok(EUCT_QUESTION.test('Can patients in Netherlands join EU trial 2024-515539-31-00?'));
  assert.ok(!EUCT_QUESTION.test('EudraCT 2015-001234-56 and NCT01234567'));
});

test('an FDA label answer keeps every indication once, without cross-references', async () => {
  const { labelCheck } = await import('../src/intents/labelcheck.js');
  const r = await labelCheck('Fact-check the official US FDA product label for losartan: verify its generic name, route, key labelled indications and contraindications.', {});
  assert.ok(r && /diabetic nephropathy/i.test(r.answer) && /left ventricular hypertrophy/i.test(r.answer));
  assert.ok(!/\[see /i.test(r.answer) && !/1\.1 Hypertension/.test(r.answer));
});
