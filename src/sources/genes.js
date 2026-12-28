// Human gene records: HGNC (approved symbols and cross-references, https://www.genenames.org/help/rest/)
// and NCBI Gene through MyGene.info (summary and GRCh38 position). Both open, no key.
import { cached, getJson } from '../http.js';

const HGNC = 'https://rest.genenames.org';
const DAY = 24 * 3600_000;
const J = { headers: { accept: 'application/json' }, timeoutMs: 8000 };

export function readGene(d) {
  if (!d?.symbol || !d.hgnc_id) return null;
  return {
    symbol: d.symbol, name: d.name ?? null, hgnc: d.hgnc_id, status: d.status ?? null, type: d.locus_type ?? null,
    location: d.location ?? null, aliases: d.alias_symbol ?? [], previous: d.prev_symbol ?? [],
    entrez: d.entrez_id ?? null, ensembl: d.ensembl_gene_id ?? null, uniprot: d.uniprot_ids ?? [], omim: d.omim_id ?? [],
    refseq: d.refseq_accession ?? [], mane: d.mane_select ?? [], modified: d.date_modified?.slice(0, 10) ?? null, read: new Date().toISOString(),
    url: `https://www.genenames.org/data/gene-symbol-report/#!/hgnc_id/${d.hgnc_id}`,
  };
}

const fetchBy = async (field, v) => readGene((await getJson('HGNC', `${HGNC}/fetch/${field}/${encodeURIComponent(v)}`, J)).response?.docs?.[0]);

/** The HGNC record with this approved symbol; an earlier or alias symbol is followed only when one gene alone has it. */
export const hgncGene = (symbol, { alias = false } = {}) => cached(`hgnc|${symbol}|${alias}`, DAY, async () => {
  const g = await fetchBy('symbol', symbol);
  if (g || !alias) return g;
  for (const f of ['prev_symbol', 'alias_symbol']) {
    const docs = (await getJson('HGNC', `${HGNC}/fetch/${f}/${encodeURIComponent(symbol)}`, J)).response?.docs ?? [];
    if (docs.length === 1) return readGene(docs[0]);
    if (docs.length) return null;
  }
  return null;
});

/** NCBI Gene's summary and GRCh38 position for a gene ID. */
export const ncbiGene = (id) => cached(`ncbig|${id}`, DAY, async () => {
  const d = await getJson('MyGene.info', `https://mygene.info/v3/gene/${encodeURIComponent(id)}?fields=symbol,summary,genomic_pos`, { timeoutMs: 8000 });
  const p = [d.genomic_pos].flat().find((x) => x && /^(?:\d+|X|Y|MT)$/.test(x.chr));
  return { summary: d.summary ?? null, pos: p ? { chr: p.chr, start: p.start, end: p.end, strand: p.strand } : null, url: `https://www.ncbi.nlm.nih.gov/gene/${id}` };
});
