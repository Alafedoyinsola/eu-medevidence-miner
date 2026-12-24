import assert from 'node:assert/strict';
import { test } from 'node:test';
import { UNIPROT_REQUEST, uniprotCheck, uniprotStated } from '../src/intents/uniprotcheck.js';
import { backgroundAnswer } from '../src/intents/background.js';

const INS = { entryType: 'UniProtKB reviewed (Swiss-Prot)', primaryAccession: 'P01308', uniProtkbId: 'INS_HUMAN', entryAudit: { entryVersion: 280, lastAnnotationUpdateDate: '2026-01-01' }, organism: { scientificName: 'Homo sapiens', commonName: 'Human', taxonId: 9606 }, proteinDescription: { recommendedName: { fullName: { value: 'Insulin' } } }, genes: [{ geneName: { value: 'INS' } }], sequence: { length: 110, molWeight: 11981 } };
async function withFetch(fn, run) { const real = globalThis.fetch; globalThis.fetch = async (u) => fn(String(u)); try { return await run(); } finally { globalThis.fetch = real; } }
const up = (u) => new Response(JSON.stringify(/search/.test(u) ? { results: [INS] } : INS));

test('what a text states about a UniProt entry is read', () => {
  const s = uniprotStated('Is reviewed UniProt entry P01308 (INS_HUMAN) the record for gene INS, with 110 amino acids?');
  assert.deepEqual([s.accession, s.entryName, s.gene, s.length, s.reviewed], ['P01308', 'INS_HUMAN', 'INS', 110, true]);
  assert.equal(UNIPROT_REQUEST.test('Maapliv contains amino acids for maple syrup urine disease.'), false);
  assert.equal(uniprotStated('The human protein P01308 is 1,110 amino acids long').length, 1110);
});

test('a UniProt question is answered from the entry; wrong values are False', async () => {
  await withFetch(up, async () => {
    const yes = await uniprotCheck('In human biology (2026-12-19), is reviewed UniProt entry P01308 (INS_HUMAN) the canonical record for gene INS, and how many amino acids long is the protein?');
    assert.equal(yes.verdict, 'True');
    assert.match(yes.answer, /110 amino acids long/);
    assert.match(yes.answer, /canonical record/);
    assert.equal((await uniprotCheck('UniProt P01308 is the insulin protein of 120 amino acids.')).verdict, 'False');
    assert.equal((await uniprotCheck('UniProt entry P01308 is the record for gene GCG.')).verdict, 'False');
    assert.equal(await uniprotCheck('UniProt P01308 is not a human protein.'), null);
  });
});

test('papers come from OpenAlex when arXiv cannot be read, and the failure is reported', async () => {
  const abstract = 'Compiler fuzzing with grammar based mutation finds miscompilation bugs in optimizing compilers and reports coverage gains over random testing.';
  const ix = {}; abstract.split(' ').forEach((w, i) => { (ix[w] ??= []).push(i); });
  const unread = [];
  const out = await withFetch((u) => (/arxiv/.test(u) ? new Response('', { status: 503 })
    : /openalex/.test(u) ? new Response(JSON.stringify({ results: [{ id: 'https://openalex.org/W1', title: 'Compiler fuzzing by grammar mutation', publication_year: 2023, abstract_inverted_index: ix }] }))
      : new Response(JSON.stringify({ query: { search: [] } }))), () => backgroundAnswer('Provide a research synthesis on compiler fuzzing by grammar mutation.', unread));
  assert.match(out.text, /^From OpenAlex/);
  assert.deepEqual(unread, ['arXiv']);
});
