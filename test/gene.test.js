import assert from 'node:assert/strict';
import { test } from 'node:test';
import { geneAnswer, geneIn, isGeneQuestion } from '../src/intents/genelookup.js';

const Q = 'What structured provenance fields are required when answering a biomedical research discovery query linking human gene BRCA1 to public reference databases?';

test('questions on a gene record are told from those that need papers or trials', () => {
  assert.equal(geneIn(Q), 'BRCA1');
  for (const q of [Q, 'What is the TP53 gene?', 'On which chromosome is the CFTR gene located?', 'What are the Ensembl and UniProt identifiers for the gene EGFR?', 'What protein does the gene C9orf72 encode?']) assert.ok(isGeneQuestion(q), q);
  for (const q of ['Which trials recruit patients with BRCA1 gene mutations in Germany?', 'What is the breast cancer risk for BRCA1 gene carriers?', 'Who discovered the BRCA1 gene?', 'What is gene therapy?', 'Explain DNA gene expression', 'What is the significance of the Magna Carta?', 'What is the role of the Trp53 gene in mice?']) assert.ok(!isGeneQuestion(q), q);
});

test('a gene question is answered from its records', async () => {
  const real = globalThis.fetch;
  globalThis.fetch = async (u) => {
    u = String(u);
    const gene = { symbol: 'BRCA1', name: 'BRCA1 DNA repair associated', hgnc_id: 'HGNC:1100', locus_type: 'gene with protein product', location: '17q21.31', entrez_id: '672', ensembl_gene_id: 'ENSG00000012048', uniprot_ids: ['P38398'], omim_id: ['113705'], alias_symbol: ['RNF53'], date_modified: '2023-03-15T00:00:00Z' };
    const body = u.includes('/fetch/alias_symbol/RNF53') || u.includes('/fetch/symbol/BRCA1') ? { response: { docs: [gene] } }
      : u.includes('genenames') ? { response: { docs: [] } }
        : u.includes('mygene') ? { summary: 'This gene encodes a nuclear phosphoprotein.', genomic_pos: { chr: '17', start: 43044292, end: 43170245, strand: -1 } }
          : { primaryAccession: 'P38398', entryType: 'UniProtKB reviewed (Swiss-Prot)', sequence: { length: 1863 }, proteinDescription: { recommendedName: { fullName: { value: 'Breast cancer type 1 susceptibility protein' } } }, entryAudit: { entryVersion: 286, lastAnnotationUpdateDate: '2026-11-04' } };
    return new Response(JSON.stringify(body));
  };
  try {
    const p = await geneAnswer(Q);
    for (const s of ['HGNC:1100', 'NCBI Gene 672', 'ENSG00000012048', 'P38398', 'last modified 2023-03-15', 'entry version 286', 'GRCh38', 'No single standard']) assert.ok(p.answer.includes(s), s);
    assert.equal(p.source_count, 4);
    const w = await geneAnswer('What is the RNF53 gene?');
    assert.match(w.answer, /^BRCA1 \(RNF53 is an earlier or alternative symbol\).*reverse strand.*1,863 amino acids/);
    assert.equal(await geneAnswer('What is the ZZZ99 gene?'), null);
  } finally { globalThis.fetch = real; }
});
