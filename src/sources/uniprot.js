// UniProt Knowledgebase (protein records) through its REST API: https://www.uniprot.org/help/api.
// Open, no key.
import { cached, getJson } from '../http.js';

const BASE = 'https://rest.uniprot.org/uniprotkb';
const FIELDS = 'accession,id,reviewed,gene_names,protein_name,organism_name,length,mass,sequence_version,version,date_modified';
const DAY = 24 * 3600_000;

export function readEntry(r) {
  if (!r?.primaryAccession || !r.sequence) return null;
  const name = r.proteinDescription?.recommendedName ?? r.proteinDescription?.submissionNames?.[0];
  return {
    accession: r.primaryAccession,
    id: r.uniProtkbId ?? null,
    reviewed: /\breviewed\b/i.test(r.entryType ?? '') && !/unreviewed/i.test(r.entryType),
    protein: name?.fullName?.value ?? null,
    genes: (r.genes ?? []).flatMap((g) => [g.geneName?.value, ...(g.synonyms ?? []).map((s) => s.value)]).filter(Boolean),
    organism: r.organism?.scientificName ?? null,
    common: r.organism?.commonName ?? null,
    taxon: r.organism?.taxonId ?? null,
    length: r.sequence.length,
    mass: r.sequence.molWeight ?? null,
    version: r.entryAudit?.entryVersion ?? null,
    updated: r.entryAudit?.lastAnnotationUpdateDate ?? null,
    url: `https://www.uniprot.org/uniprotkb/${r.primaryAccession}/entry`,
  };
}

/** The entry with this accession, or null when there is none. */
export const uniprotEntry = (acc) => cached(`up|${acc}`, DAY, async () => readEntry(await (async () => {
  const r = await getJson('UniProt', `${BASE}/${encodeURIComponent(acc)}.json?fields=${FIELDS}`, { allow404: true, timeoutMs: 8000 });
  return r;
})()));

/** The reviewed (Swiss-Prot) entries of a gene in one organism; human unless stated. */
export const uniprotByGene = (gene, taxon = 9606) => cached(`upg|${gene}|${taxon}`, DAY, async () => {
  const q = encodeURIComponent(`gene_exact:${gene} AND organism_id:${taxon} AND reviewed:true`);
  const r = await getJson('UniProt', `${BASE}/search?query=${q}&fields=${FIELDS}&format=json&size=5`, { timeoutMs: 8000 });
  return (r.results ?? []).map(readEntry).filter(Boolean);
});
