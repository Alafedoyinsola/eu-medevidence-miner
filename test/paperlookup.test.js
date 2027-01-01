import { test } from 'node:test';
import assert from 'node:assert/strict';
import { designOf, namedPaper } from '../src/intents/paperlookup.js';

test('a paper named by author, PMID or DOI is recognised, a sponsor is not', () => {
  const n = namedPaper('Was the NEJM hydroxychloroquine study of hospitalised patients by Geleris randomised?');
  assert.equal(n.author, 'Geleris'); assert.equal(n.journal, 'N Engl J Med');
  assert.equal(namedPaper('What did McMurray et al. find on dapagliflozin?').author, 'McMurray');
  assert.equal(namedPaper('Was PMID 32379955 randomised?').pmid, '32379955');
  assert.equal(namedPaper('What does doi 10.1056/NEJMoa2012410 show?').doi, '10.1056/NEJMoa2012410');
  assert.equal(namedPaper('Which phase III trials by Novartis are recruiting in Germany?'), null);
  assert.equal(namedPaper('Which psoriasis trials are recruiting in Germany?'), null);
});

test('the design is read from the record, not from a mention of trials that are needed', () => {
  const obs = { types: ['Journal Article', 'Observational Study'], title: 'Observational Study of X', abstract: 'We compared outcomes using a propensity score. Randomized, controlled trials are needed.' };
  assert.equal(designOf(obs).randomised, false);
  assert.equal(designOf({ types: ['Randomized Controlled Trial'], title: 'X', abstract: '' }).randomised, true);
  assert.equal(designOf({ types: ['Meta-Analysis'], title: 'X', abstract: 'Randomized controlled trials were pooled.' }).randomised, null);
  assert.equal(designOf({ types: ['Journal Article'], title: 'X', abstract: 'A narrative.' }), null);
});

test('a question for the author is answered with the name, not a summary', async () => {
  const { authorsAsked } = await import('../src/intents/paperlookup.js');
  const a = { authors: ['Diaz', 'Van Loon'], people: ['Ana M Diaz', 'Peter Van Loon'] };
  assert.match(authorsAsked('Who is the first author of this paper?', a), /^The first author is Ana M Diaz\. Authors, in order: Ana M Diaz, Peter Van Loon\.$/);
  assert.match(authorsAsked('What author name is written before the bracketed identifiers in the first author entry?', a), /Ana M Diaz.*prints no identifiers in brackets/);
  assert.match(authorsAsked('Who was the last author?', a), /^The last author is Peter Van Loon/);
  assert.equal(authorsAsked('Was the study by Diaz randomised?', a), null);
  assert.equal(authorsAsked('What did the authors conclude?', a), null);
});

test('a paper found by title without a DOI is still read, by its PMID', async () => {
  const { idOf } = await import('../src/intents/citation.js');
  assert.deepEqual(idOf({ doi: null, pmid: '15054254' }), { pmid: '15054254' });
  assert.deepEqual(idOf({ doi: '10.1/x', pmid: '1' }), { doi: '10.1/x' });
  assert.equal(idOf(null), null);
});
