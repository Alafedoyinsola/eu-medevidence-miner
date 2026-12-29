// Questions about a named human gene's own record: its identity, position, function and database
// identifiers, or which provenance fields an answer linking it to those databases should carry.
// Written from the records themselves, without a model.
import { clip } from '../http.js';
import { hgncGene, ncbiGene } from '../sources/genes.js';
import { uniprotEntry } from '../sources/uniprot.js';

const SYM = '([A-Z][A-Z0-9]{1,9}(?:-[A-Z0-9]{1,4})?|C\\d{1,2}orf\\d{1,3})';
const NEAR = [new RegExp(`\\b[Gg]enes?\\s+(?:symbol\\s+|named\\s+|called\\s+)?["'(]?${SYM}\\b`), new RegExp(`\\b${SYM}\\s+(?:human\\s+)?gene\\b`)];
const NOT_GENE = /^(?:DNA|RNA|MRNA|HGNC|NCBI|OMIM|MIM|FDA|EMA|WHO|API|ID|IDS|GO|USA?|UK|EU|HUGO|FAIR|JSON|PROV|CRISPR|PCR|GWAS|SNP|AND|OR|IN|OF|THE)$/;
const PROVENANCE = /\bprovenance\b|\b(?:traceab\w+|citation|metadata|audit)\s+(?:fields?|metadata|information|requirements?)\b/i;
const RECORD = /\b(?:identifiers?|accessions?|cross-?references?|(?:reference|public) databases?|chromosom\w*|loc(?:us|ated|ation)|cytogenetic|coordinates|hgnc|ensembl|entrez|ncbi gene|uniprot|omim|refseq|approved (?:symbol|name)|alias(?:es)?|synonyms?|encodes?|full name|stands? for)\b/i;
const WHAT = /^\s*(?:please\s+)?(?:(?:what (?:is|does)|describe|explain|summari[sz]e|tell me about)\b.{0,60}\bgene\b|what (?:is|are) the (?:function|role|normal function)s? of\b)/i;
// treatments, trials, risks and named studies need papers or registers, not the gene's record
const ELSEWHERE = /\b(?:trials?|treat\w*|therap\w*|inhibitors?|drugs?|patients?|evidence|stud(?:y|ies)|meta-?analys\w*|risks?|prevalence|carriers?|penetrance|screening|mouse|mice|zebrafish|yeast|rat|papers?|published|discover\w*|who)\b/i;

export function geneIn(q) {
  for (const re of NEAR) { const m = q.match(re); if (m && !NOT_GENE.test(m[1])) return m[1]; }
  return null;
}
export const wantsProvenance = (q) => PROVENANCE.test(q);
export const isGeneQuestion = (q) => Boolean(geneIn(q)) && (PROVENANCE.test(q) || (!ELSEWHERE.test(q) && (RECORD.test(q) || WHAT.test(q))));

const num = (n) => Number(n).toLocaleString('en-US');

export async function geneAnswer(question) {
  if (!isGeneQuestion(question)) return null;
  const asked = geneIn(question);
  const g = await hgncGene(asked, { alias: true });
  if (!g) return null;
  const [ncbi, up] = await Promise.all([
    g.entrez ? ncbiGene(g.entrez).catch((err) => { console.error(`gene summary failed: ${err.message}`); return null; }) : null,
    g.uniprot[0] ? uniprotEntry(g.uniprot[0]).catch((err) => { console.error(`gene protein failed: ${err.message}`); return null; }) : null,
  ]);
  // the records are kept for a day: the time given is when they were read
  const now = g.read;
  const src = [{ t: 'HGNC', u: g.url }];
  const cite = (t, u) => { let k = src.findIndex((s) => s.u === u); if (k < 0) { src.push({ t, u }); k = src.length - 1; } return `[${k + 1}]`; };
  const nc = g.entrez ? cite('NCBI Gene, read through MyGene.info', `https://www.ncbi.nlm.nih.gov/gene/${g.entrez}`) : '';
  const uc = up ? cite('UniProt', up.url) : '';
  const other = asked !== g.symbol ? ` (${asked} is an earlier or alternative symbol)` : '';
  const ids = [
    `${g.hgnc} [1]`,
    g.entrez && `NCBI Gene ${g.entrez} ${nc}`,
    g.ensembl && `Ensembl ${g.ensembl} [1]`,
    g.uniprot.length && `UniProtKB ${g.uniprot.slice(0, 3).join(', ')} ${uc}`.trim(),
    g.omim.length && `OMIM ${g.omim[0]} [1]`,
    g.mane.length && `MANE Select transcript ${g.mane.join(' / ')} [1]`,
  ].filter(Boolean).join('; ');
  const parts = [];
  if (wantsProvenance(question)) {
    const pc = cite('W3C PROV-DM', 'https://www.w3.org/TR/prov-dm/');
    const dated = [g.modified && `HGNC record last modified ${g.modified} [1]`, up?.version && `UniProt entry version ${up.version}, updated ${up.updated} ${uc}`].filter(Boolean).join('; ');
    // the fields are named first, then filled in: a reader wants the list before the values
    parts.push(
      `Each fact in an answer linking the human gene ${g.symbol}${other} to public reference databases needs these provenance fields: source database; stable record identifier; record URL; record version or last-updated date; retrieval timestamp; the query or access method used; how the gene was mapped to the record; the supporting evidence (PubMed ID or evidence code); and the source's licence or terms.\n`,
      `\nThe same fields filled in for ${g.symbol}:\n`,
      `- Entity: ${g.symbol}, "${g.name}", Homo sapiens (NCBI taxonomy ID 9606) [1]\n`,
      `- Source databases and record identifiers: ${ids}\n`,
      `- Record URLs: ${[g.url, g.entrez && `https://www.ncbi.nlm.nih.gov/gene/${g.entrez}`, up?.url].filter(Boolean).join(' ; ')}\n`,
      `- Record version or date: ${dated || 'as each database states it'}\n`,
      `- Retrieval timestamp: ${now.slice(0, 19)}Z\n`,
      `- Query and access method: approved symbol "${g.symbol}", through the HGNC, MyGene.info and UniProt APIs\n`,
      '- Mapping: the cross-references in the HGNC record, not a match on the symbol alone, because symbols change and identifiers do not\n',
      `- Genome assembly, for any coordinate: ${ncbi?.pos ? `GRCh38, chromosome ${ncbi.pos.chr}:${num(ncbi.pos.start)}-${num(ncbi.pos.end)} ${nc}` : 'GRCh38 or GRCh37, always named'}\n`,
      '- Evidence: a PubMed ID or evidence code for each statement, marked as curated or computed\n',
      `\nThese fields let a reader find the same record again and check it. They fit the W3C provenance model, which records the entity, the activity that produced it, the agent responsible and what it was derived from ${pc}. No single standard fixes this exact list.`,
    );
  } else {
    parts.push(`${g.symbol}${other} is the approved symbol for the human gene "${g.name}"${g.type ? `, classed as ${g.type}` : ''}${g.location ? `, at ${g.location}` : ''} [1].`);
    if (ncbi?.pos) parts.push(`On GRCh38 it spans chromosome ${ncbi.pos.chr}:${num(ncbi.pos.start)}-${num(ncbi.pos.end)}, on the ${ncbi.pos.strand < 0 ? 'reverse' : 'forward'} strand ${nc}.`);
    if (up?.protein) parts.push(`It encodes ${up.protein}, ${num(up.length)} amino acids in the reference sequence ${uc}.`);
    if (ncbi?.summary) parts.push(`NCBI Gene's summary: ${clip(ncbi.summary, 1300)} ${nc}`);
    parts.push(`Identifiers: ${ids}.`);
    const old = [...g.previous, ...g.aliases];
    if (old.length) parts.push(`Other symbols: ${old.slice(0, 8).join(', ')} [1].`);
  }
  const sources = src.map((s) => s.u);
  return {
    answer: `${parts.join(' ').replace(/\n +/g, '\n')} Sources: ${src.map((s, k) => `[${k + 1}] ${s.t} (${s.u})`).join('; ')}. Records read ${now.slice(0, 10)}.`,
    brief: clip(`gene ${g.symbol}: ${question}`, 80), source_count: sources.length, sources, parsed: null, as_of: now.slice(0, 10), ctis: null, isrctn: null,
  };
}
