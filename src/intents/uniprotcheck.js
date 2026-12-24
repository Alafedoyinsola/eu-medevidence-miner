// Questions and claims about a protein's UniProt record ("is reviewed entry P01308 the record for
// gene INS, and how long is the protein?"), answered from the entry itself. What the text states
// (accession, entry name, gene, length, mass, reviewed or not) is compared with the record.
import { clip } from '../http.js';
import { uniprotByGene, uniprotEntry } from '../sources/uniprot.js';

const ACCESSION = /\b(?:[OPQ]\d[A-Z\d]{3}\d|[A-NR-Z]\d(?:[A-Z][A-Z\d]{2}\d){1,2})\b/;
const NAMED = /\b(?:uniprot\w*|swiss-?prot)\b/i;
export const UNIPROT_REQUEST = { test: (t) => NAMED.test(t) || (ACCESSION.test(t) && /\b(?:protein|gene|amino acids?|residues|kda)\b/i.test(t)) };

const TAXA = [[/\b(?:mouse|murine|mus musculus)\b/i, 10090], [/\b(?:rat|rattus norvegicus)\b/i, 10116], [/\b(?:yeast|saccharomyces cerevisiae)\b/i, 559292], [/\b(?:e\. ?coli|escherichia coli)\b/i, 83333], [/\b(?:zebrafish|danio rerio)\b/i, 7955]];
const NOT_GENES = new Set('DNA RNA MRNA EMA FDA NIH NCBI EBI EMBL SIB PIR ID AA KDA DA PDB EU US UK THE IS TRUE FALSE HGNC UNIPROT UNIPROTKB'.split(' '));
const num = (s) => Number(String(s).replace(/[,\s]/g, ''));

/** What the text states about the entry. */
export function uniprotStated(text) {
  const t = String(text);
  const entryName = t.match(/\b[A-Z\d]{1,10}_[A-Z\d]{3,5}\b/)?.[0] ?? null;
  const rest = t.replace(/\b[A-Z\d]{1,10}_[A-Z\d]{3,5}\b/g, ' ');
  const accession = rest.match(ACCESSION)?.[0] ?? null;
  const isGene = (g) => g && /[A-Z]/.test(g) && !NOT_GENES.has(g.toUpperCase()) && g !== accession;
  const after = rest.match(/\bgene\s+(?:symbol\s+|named?\s+|called\s+)?([A-Za-z][A-Za-z\d-]{1,11})\b/)?.[1];
  const before = rest.match(/\b([A-Z][A-Za-z\d-]{1,11})\s+(?:gene|protein)\b/)?.[1];
  const any = [...rest.matchAll(/\b[A-Z][A-Z\d]{1,9}\b/g)].map((m) => m[0]).find((g) => isGene(g) && !ACCESSION.test(g));
  const gene = [after, before && /[A-Z\d].*[A-Z\d]/.test(before) ? before : null, any].find(isGene) ?? null;
  const length = t.match(/\b(\d{1,3}(?:[, ]\d{3})+|\d{2,5})(?:\s+|-)(?:amino[- ]acids?|aa|residues)\b/i)?.[1] ?? t.match(/\blength (?:of|is|=)\s*(\d{1,3}(?:,\d{3})+|\d{2,5})\b/i)?.[1];
  const kda = t.match(/\b(\d+(?:\.\d+)?)\s*kda\b/i)?.[1];
  return {
    accession, entryName, gene, length: length ? num(length) : null, kda: kda ? Number(kda) : null,
    unreviewed: /\bunreviewed\b|\btrembl\b/i.test(t), reviewed: /\breviewed\b|\bswiss-?prot\b/i.test(t),
    taxon: TAXA.find(([re]) => re.test(t))?.[1] ?? 9606,
    taxonNamed: TAXA.find(([re]) => re.test(t))?.[1] ?? (/\b(?:human|homo sapiens)\b/i.test(t) ? 9606 : null),
  };
}

const thousands = (n) => n.toLocaleString('en-US');

/** What the stated values get wrong about entry `e`. */
export function uniprotWrong(s, e) {
  const wrong = [];
  const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
  if (s.gene && e.genes.length && !e.genes.some((g) => same(g, s.gene)) && !same(e.protein, s.gene)) wrong.push(`${e.accession} is the record for gene ${e.genes[0]}, not ${s.gene}`);
  if (s.entryName && e.id && !same(s.entryName, e.id)) wrong.push(`the entry name is ${e.id}, not ${s.entryName}`);
  if (s.length && s.length !== e.length) wrong.push(`the protein is ${thousands(e.length)} amino acids long, not ${thousands(s.length)}`);
  if (s.kda && e.mass && Math.abs(s.kda - e.mass / 1000) > Math.max(1, e.mass / 1000 * 0.03)) wrong.push(`the mass is ${(e.mass / 1000).toFixed(1)} kDa, not ${s.kda} kDa`);
  if (s.unreviewed && e.reviewed) wrong.push('the entry is reviewed (Swiss-Prot), not unreviewed');
  else if (!s.unreviewed && s.reviewed && !e.reviewed) wrong.push('the entry is unreviewed (TrEMBL), not reviewed');
  if (s.taxonNamed && e.taxon && s.taxonNamed !== e.taxon) wrong.push(`the entry is from ${e.organism}${e.common ? ` (${e.common})` : ''}`);
  return wrong;
}

/** The answer, or null when no entry could be identified (the caller goes on). */
export async function uniprotCheck(claim) {
  // a denial ("is not the record for ...") is left to the reader of the evidence
  if (/\b(?:not|never|isn't|no longer)\b/i.test(claim)) return null;
  const s = uniprotStated(claim);
  let e = s.accession ? await uniprotEntry(s.accession) : null;
  const ofGene = s.gene ? await uniprotByGene(s.gene, e?.taxon ?? s.taxon).catch(() => []) : [];
  if (!e && s.accession) return null;
  if (!e) e = ofGene[0] ?? null;
  if (!e) return null;
  const wrong = uniprotWrong(s, e);
  const verdict = wrong.length ? 'False' : 'True';
  const species = e.common ? e.common.toLowerCase() : e.organism;
  const canonical = s.gene && ofGene.some((x) => x.accession === e.accession)
    ? ofGene.length === 1 ? `it is the only reviewed ${species} entry for gene ${e.genes[0]}, so it is the canonical record` : `it is one of ${ofGene.length} reviewed ${species} entries for gene ${s.gene}`
    : null;
  const lead = wrong.length
    ? `UniProt does not match what is stated: ${wrong.join('; ')}.`
    : `UniProt entry ${e.accession} (${e.id}) is the ${e.reviewed ? 'reviewed (Swiss-Prot)' : 'unreviewed (TrEMBL)'} record for ${species} ${e.genes[0] ? `gene ${e.genes[0]}` : e.protein}, and the protein is ${thousands(e.length)} amino acids long.`;
  const facts = [`${e.accession} (${e.id})`, `protein ${e.protein}`, e.genes.length ? `gene ${e.genes[0]}${e.genes.length > 1 ? ` (also ${e.genes.slice(1, 4).join(', ')})` : ''}` : null, `organism ${e.organism}`, `canonical sequence length ${thousands(e.length)} amino acids`, e.mass ? `mass ${thousands(e.mass)} Da` : null, e.reviewed ? 'status reviewed (Swiss-Prot)' : 'status unreviewed (TrEMBL)'].filter(Boolean).join('; ');
  const reasoning = `${lead}${canonical ? ` In UniProt ${canonical}.` : ''} Record: ${facts}. Source: UniProtKB entry version ${e.version}, last updated ${e.updated}.`;
  return { claim, verdict, brief: clip(`${verdict}: UniProt ${e.accession}, ${e.genes[0] ?? e.protein}, ${e.length} aa`, 80), answer: `${verdict}. ${reasoning}`, reasoning, sources: [e.url], noRewrite: true };
}
