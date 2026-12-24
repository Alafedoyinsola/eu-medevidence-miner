// OpenAlex (published papers in every field), read with abstracts: stands in when arXiv has nothing
// or cannot be read. Open; a free key (env OPENALEX_API_KEY) is used when there is one.
import { cached, getJson } from '../http.js';

const clean = (s) => String(s ?? '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
export const unInvert = (ix) => { const out = []; for (const [w, at] of Object.entries(ix ?? {})) for (const i of at) out[i] = w; return out.join(' '); };

export async function openAlexPapers(query, max = 25) {
  const key = process.env.OPENALEX_API_KEY?.trim();
  return cached(`oa|${max}|${query}`, 24 * 3600_000, async () => {
    const r = await getJson('OpenAlex', `https://api.openalex.org/works?per-page=${max}&filter=has_abstract:true,is_retracted:false&select=id,doi,title,publication_year,abstract_inverted_index&search=${encodeURIComponent(query)}${key ? `&api_key=${encodeURIComponent(key)}` : ''}`, { timeoutMs: 6000 });
    return (r.results ?? []).filter((a) => a.title).map((a) => ({ title: clean(a.title), year: String(a.publication_year ?? 'n.d.'), abstract: clean(unInvert(a.abstract_inverted_index)), url: a.doi ?? a.id, via: 'OpenAlex' })).filter((p) => p.abstract.length > 100);
  });
}
