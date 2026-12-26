import assert from 'node:assert/strict';
import { test } from 'node:test';
import { askedTitle, compareCitation, parseCitation, sameJournal } from '../src/intents/citation.js';
import { sameTitle } from '../src/sources/crossref.js';

const T = 'Protocol to study oxygen dynamics in the in vivo mouse brain using bioluminescence microscopy';
const W = { doi: '10.1016/j.xpro.2024.103334', title: T, subtitle: '', journal: 'STAR Protocols', short: 'STAR Protocols', authors: [{ family: 'Asiminas', given: 'Antonios' }], date: '2024-12', online: null, print: '2024-12' };

test('a citation is read into its parts; a claim about findings is not a citation', () => {
  assert.deepEqual(parseCitation(`Asiminas A, “${T}”, DOI 10.1016/j.xpro.2024.103334, PMID 39321002.`), { title: T, author: 'Asiminas', journal: null, year: null, doi: '10.1016/j.xpro.2024.103334', pmid: '39321002' });
  const c = parseCitation(`The paper "${T}" was published in STAR Protocols in 2024 by Antonios Asiminas.`);
  assert.deepEqual([c.journal, c.year, c.author], ['STAR Protocols', '2024', 'Asiminas']);
  assert.equal(parseCitation('The RECOVERY trial (PMID 32678530) found that dexamethasone reduced mortality.'), null);
  assert.equal(parseCitation('Ozempic was approved in the EU in 2018.'), null);
});

test('each part is compared with the record, and a PMID of another paper is caught', () => {
  const c = parseCitation(`Asiminas A, “${T}”, DOI 10.1016/j.xpro.2024.103334, PMID 39321002.`);
  const r = compareCitation(c, W, { title: 'Cascaded Thinning in EEG Signal Processing.', doi: '10.1109/TNSRE.2024.3465515', journal: 'X', year: '2024' }, '39331498');
  assert.deepEqual(r.map((p) => [p.part, p.ok]), [['title', true], ['author', true], ['DOI', true], ['PMID', false]]);
  assert.match(r[3].say, /right PMID is 39331498/);
});

test('titles and journals match across indexes', () => {
  assert.ok(sameTitle('Protocol to study oxygen\u00a0dynamics: a <i>test</i>', 'protocol to study oxygen dynamics – a test.'));
  assert.ok(!sameTitle('Coffee and mortality', 'Coffee and mortality in women'));
  assert.ok(sameJournal('Nat Commun', 'Nature Communications'));
  assert.ok(!sameJournal('Nature', 'Nature Communications'));
});

test('the title a journal question names', () => {
  assert.equal(askedTitle(`In which journal did "${T}" appear, and in what year was it first published?`), T);
  assert.equal(askedTitle('In which journal was Highly accurate protein structure prediction with AlphaFold published?'), 'Highly accurate protein structure prediction with AlphaFold');
  assert.equal(askedTitle('Which psoriasis trials are recruiting in Germany?'), null);
});

test('a citation without quotation marks is still a citation', () => {
  const c = parseCitation(`Asiminas A, ${T}, DOI 10.1016/j.xpro.2024.103334, PMID 39321002.`);
  assert.deepEqual([c.author, c.title, c.pmid], ['Asiminas', null, '39321002']);
});
