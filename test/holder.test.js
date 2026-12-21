import assert from 'node:assert/strict';
import { test } from 'node:test';
import { indicationCheck } from '../src/intents/factcheck.js';
import { claimedCompany, companyCore, holderCheck } from '../src/intents/holdercheck.js';

const OZ = [{ name: 'Ozempic', inn: 'semaglutide', active_substance: 'semaglutide', holder: 'Novo Nordisk A/S', indication_summary: 'Ozempic is indicated for the treatment of adults with type 2 diabetes', therapeutic_area: 'Diabetes Mellitus' }];
const ALL = ['Novo Nordisk A/S', 'Eli Lilly Nederland B.V.', 'Pfizer Europe MA EEIG', 'Teva B.V.'];
const check = (c, m = OZ) => holderCheck(c, m, ALL);

test('the right holder is confirmed, with or without its legal form', () => {
  for (const c of ['Novo Nordisk A/S holds the EU licence for Ozempic.', 'Novo Nordisk is the marketing authorisation holder of Ozempic', 'The EU marketing authorisation for Ozempic is held by Novo Nordisk.', "Ozempic's marketing authorisation holder is Novo Nordisk A/S"]) assert.deepEqual([check(c)?.settled, check(c)?.actual], [true, true], c);
});

test('a wrong holder is refuted, known to the register or not', () => {
  for (const c of ['Pfizer holds the EU licence for Ozempic.', 'The EU marketing authorisation for Ozempic is held by Eli Lilly Nederland B.V.', 'Acme Pharma GmbH holds the European authorisation for Ozempic.', 'Who holds the EU licence for Ozempic? It is claimed to be Teva B.V.']) assert.deepEqual([check(c)?.settled, check(c)?.actual], [true, false], c);
});

test('a claim naming no company, or one of the same group, is not settled', () => {
  assert.equal(check('Someone holds the EU licence for Ozempic').settled, false);
  assert.equal(holderCheck('Janssen holds the EU licence for Xdrug', [{ name: 'Xdrug', holder: 'Janssen-Cilag International N.V.' }], []).settled, false);
});

test('other claims are not read as holder claims', () => {
  assert.equal(check('Ozempic is authorised in the EU for type 2 diabetes'), null);
  assert.equal(check('Ozempic holds back appetite'), null);
});

test('company names and the medicine as its own indication', () => {
  assert.equal(companyCore('Eli Lilly Nederland B.V.'), 'eli lilly');
  assert.equal(claimedCompany('Which company holds the licence?'), null);
  assert.equal(indicationCheck('X holds the EU licence for Ozempic.', OZ[0]), null);
  assert.equal(indicationCheck('The licence for Ozempic is held by X', OZ[0]), null);
  assert.equal(indicationCheck('Ozempic is authorised for type 2 diabetes in the EU', OZ[0]).covered, true);
});
