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

const FIELDS = 'DOI,title,subtitle,container-title,short-container-title,author,issued,published-online,published-print,volume,issue,page,article-number,type,publisher';
const day = (d) => { const p = d?.['date-parts']?.[0]; return p?.[0] ? p.map((n) => String(n).padStart(2, '0')).join('-') : null; };
const asWork = (a) => ({
  doi: a.DOI, title: clean(a.title?.[0]), subtitle: clean(a.subtitle?.[0]), journal: clean(a['container-title']?.[0]), short: clean(a['short-container-title']?.[0]),
  authors: (a.author ?? []).map((x) => ({ family: clean(x.family ?? x.name), given: clean(x.given) })), date: day(a.issued), online: day(a['published-online']), print: day(a['published-print']),
  volume: a.volume ?? null, issue: a.issue ?? null, page: a['article-number'] ?? a.page ?? null, type: a.type, publisher: clean(a.publisher),
});
/** Titles compared on their letters and digits alone: markup, dashes and odd spaces differ between indexes. */
export const titleKey = (s) => clean(s).normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
export function sameTitle(a, b) {
  const [x, y] = [titleKey(a), titleKey(b)];
  return x.length > 0 && (x === y || (Math.min(x.length, y.length) >= 40 && (x.startsWith(y) || y.startsWith(x)))); // one may leave out the subtitle
}

/** The record of one DOI; null when Crossref holds none. */
export async function crossrefWork(doi) {
  return cached(`crw|${doi.toLowerCase()}`, 24 * 3600_000, async () => {
    const r = await getJson('Crossref', `https://api.crossref.org/works/${encodeURIComponent(doi)}`, { timeoutMs: 8000 }).catch((err) => { if (/\b404\b/.test(err.message)) return null; throw err; });
    return r?.message ? asWork(r.message) : null;
  });
}

/** The published work with exactly this title (a journal version ahead of a preprint); null when there is none. */
export async function crossrefByTitle(title) {
  return cached(`crt|${titleKey(title)}`, 24 * 3600_000, async () => {
    const r = await getJson('Crossref', `https://api.crossref.org/works?rows=8&filter=type:journal-article,type:proceedings-article,type:posted-content,type:book-chapter,type:book,type:monograph&select=${FIELDS}&query.bibliographic=${encodeURIComponent(title)}`, { timeoutMs: 6000 });
    const rank = (w) => ({ 'journal-article': 0, 'proceedings-article': 1, 'book-chapter': 2, book: 2, monograph: 2, 'posted-content': 4 }[w.type] ?? 3);
    return (r.message?.items ?? []).map(asWork).filter((w) => !['dataset', 'peer-review', 'component'].includes(w.type) && (sameTitle(w.title, title) || sameTitle(`${w.title} ${w.subtitle}`, title)))
      .sort((a, b) => rank(a) - rank(b))[0] ?? null;
  });
}
