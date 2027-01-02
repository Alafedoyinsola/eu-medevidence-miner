import test from 'node:test';
import assert from 'node:assert/strict';
import { PUBCHEM_REQUEST, parseFormula, statedFormulas, statedMasses, pubchemSubjects } from '../src/intents/pubchemcheck.js';
import { LABEL_REQUEST } from '../src/intents/labelcheck.js';

test('PubChem requests are recognised, other claims are not', () => {
  for (const t of [
    'The NIH PubChem molecular formula and molar mass (g/mol) for amoxicillin (CID 33613).',
    'Caffeine has the molecular formula C8H10N4O2.',
    'What is the CAS number of metformin?',
  ]) assert.ok(PUBCHEM_REQUEST.test(t), t);
  for (const t of [
    'Augustus died in 14 AD.',
    'The Eiffel Tower is taller than the Statue of Liberty.',
    'The official US FDA product label for omeprazole (omeprazole): verify its generic name, route of administration',
  ]) assert.equal(PUBCHEM_REQUEST.test(t), false, t);
  assert.equal(LABEL_REQUEST.test('The molar mass of aspirin is 180.16 g/mol.'), false);
});

test('formulas are parsed and compared by element counts', () => {
  assert.deepEqual(parseFormula('C16H19N3O5S'), { C: 16, H: 19, N: 3, O: 5, S: 1 });
  assert.deepEqual(parseFormula('C₈H₁₀N₄O₂'), { C: 8, H: 10, N: 4, O: 2 });
  assert.equal(parseFormula('Qx2'), null);
  assert.deepEqual(statedFormulas('Caffeine has the molecular formula C8H10N4O2 (CID 2519).'), ['C8H10N4O2']);
  assert.deepEqual(statedFormulas('The NIH PubChem record for CID 33613'), []);
});

test('stated masses are read, CIDs are not', () => {
  assert.deepEqual(statedMasses('The molar mass of aspirin is 180.16 g/mol.'), [180.16]);
  assert.deepEqual(statedMasses('molecular weight of 206.28'), [206.28]);
  assert.deepEqual(statedMasses('The molar mass (g/mol) for amoxicillin (CID 33613).'), []);
});

test('compound names and CIDs are read from the text', () => {
  assert.deepEqual(pubchemSubjects('The NIH PubChem molecular formula and molar mass (g/mol) for amoxicillin (CID 33613).'), { cid: 33613, names: ['amoxicillin'] });
  assert.deepEqual(pubchemSubjects('Caffeine has the molecular formula C8H10N4O2.').names, ['Caffeine']);
  assert.deepEqual(pubchemSubjects('PubChem CID 2244 is ibuprofen.'), { cid: 2244, names: ['ibuprofen'] });
  assert.deepEqual(pubchemSubjects('What is the CAS number of metformin according to PubChem?').names, ['metformin']);
});

test('the usual CAS number and a salt written metal first; other questions are left alone', async () => {
  const { commonCas } = await import('../src/sources/pubchem.js');
  const { compoundAnswer, metalFirst } = await import('../src/intents/pubchemcheck.js');
  const row = (s) => ({ StringWithMarkup: [{ String: s }] });
  assert.equal(commonCas({ a: [row('58560-75-1'), row('15687-27-1'), row('15687-27-1')] }), '15687-27-1');
  assert.equal(commonCas(null), null);
  assert.equal(metalFirst('ClNa'), 'NaCl'); assert.equal(metalFirst('Cl2Mg'), 'MgCl2'); assert.equal(metalFirst('C8H10N4O2'), 'C8H10N4O2'); assert.equal(metalFirst('H2O'), 'H2O');
  for (const q of ['Compare the molar mass of water and ethanol', 'What is the molar mass of water and ethanol?', 'How many trials report the molecular weight of heparin?', 'What is the capital of Australia?']) assert.equal(await compoundAnswer(q), null);
});
