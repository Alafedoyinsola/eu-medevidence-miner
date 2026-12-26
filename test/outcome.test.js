import assert from 'node:assert/strict';
import { test } from 'node:test';
import { outcomeQuestion, postedResult } from '../src/intents/outcome.js';
import { isNested, nameIn, titlesIn } from '../src/intents/background.js';

test('a question on how a company trial will turn out names the company and the drug', () => {
  assert.deepEqual(outcomeQuestion("Will Sanofi's Venglustat trial show efficacy?"), { sponsor: 'Sanofi', subject: 'Venglustat' });
  assert.deepEqual(outcomeQuestion('Will Merck’s R-DXd trial show efficacy?'), { sponsor: 'Merck', subject: 'R-DXd' });
  assert.deepEqual(outcomeQuestion("Will Sanofi's new COVID-flu vaccine show efficacy?"), { sponsor: 'Sanofi', subject: 'COVID-flu vaccine' });
  assert.deepEqual(outcomeQuestion("Will Novo Nordisk's phase 3 CagriSema trial meet its primary endpoint?"), { sponsor: 'Novo Nordisk', subject: 'CagriSema' });
});

test('other questions are left to the other checks', () => {
  for (const q of ["Will Ireland's new housing policy work?", 'Does metformin reduce mortality in type 2 diabetes?', 'Which phase III trials for psoriasis are recruiting in Germany?', "What is Alzheimer's disease?"]) assert.equal(outcomeQuestion(q), null, q);
});

test('posted primary results are quoted with their P value and interval', () => {
  const r = { resultsSection: { outcomeMeasuresModule: { outcomeMeasures: [{ type: 'PRIMARY', title: 'Change in TKV', analyses: [{ pValue: '<0.001', paramType: 'Difference', paramValue: '-2.1', ciPctValue: '95', ciLowerLimit: '-3', ciUpperLimit: '-1' }] }, { type: 'SECONDARY', title: 'Other' }] } } };
  assert.equal(postedResult(r), '1 primary outcome: "Change in TKV": P < 0.001; Difference -2.1, 95% CI -3 to -1');
  assert.equal(postedResult({}), null);
});

test('a question that only describes its subject asks for articles by name', () => {
  assert.ok(isNested('The Distribution of Industry act was passed by a man who was prime minister when?'));
  assert.ok(!isNested('Who was prime minister of the UK in 1950?'));
  assert.deepEqual(titlesIn('{"titles":["Hugh Dalton","Attlee ministry"]}'), ['Hugh Dalton', 'Attlee ministry']);
});

test('the name a question gives is found without its first word', () => {
  assert.equal(nameIn('The Distribution of Industry act was passed by a man who was prime minister when?'), 'Distribution of Industry');
  assert.equal(nameIn('Who directed the film that won?'), null);
});
