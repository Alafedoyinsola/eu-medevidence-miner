// Crossref: titles and abstracts of published work in any field, read when OpenAlex cannot be. Open, no key.
import { cached, getJson } from '../http.js';

const clean = (s) => String(s ?? '').replace(/<[^>]*>/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim().replace(/^Abstract[\s:.]*/i, '');

export async function crossrefPapers(query, max = 25) {
  return cached(`cr|${max}|${query}`, 24 * 3600_000, async () => {
    const r = await getJson('Crossref', `https://api.crossref.org/works?rows=${max}&filter=has-abstract:true&select=DOI,title,abstract,issued&query.bibliographic=${encodeURIComponent(query)}`, { timeoutMs: 8000 });
    return (r.message?.items ?? []).filter((a) => a.title?.[0] && a.DOI)
      .map((a) => ({ title: clean(a.title[0]), year: String(a.issued?.['date-parts']?.[0]?.[0] ?? 'n.d.'), abstract: clean(a.abstract), url: `https://doi.org/${a.DOI}`, via: 'Crossref' }))
      .filter((p) => p.abstract.length > 100);
  });
}

/** Published standards (IEEE, BSI and others) by title. Their records seldom hold an abstract. */
export async function crossrefStandards(query, max = 12) {
  return cached(`crs|${max}|${query}`, 24 * 3600_000, async () => {
    const r = await getJson('Crossref', `https://api.crossref.org/works?rows=${max}&filter=type:standard&select=DOI,title,publisher&query.bibliographic=${encodeURIComponent(query)}`, { timeoutMs: 8000 });
    return (r.message?.items ?? []).filter((a) => a.title?.[0] && a.DOI)
      .map((a) => ({ title: clean(a.title[0]).replace(/\ufffd+/g, ' -').replace(/\s+/g, ' '), publisher: clean(a.publisher), url: `https://doi.org/${a.DOI}` }));
  });
}
