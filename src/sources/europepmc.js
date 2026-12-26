// Europe PMC: the most cited papers for a query. PubMed's own search cannot sort by citations.
import { cached, getJson } from '../http.js';

export async function mostCited(query, n = 12) {
  return cached(`epmc|${n}|${query}`, 12 * 3600_000, async () => {
    const r = await getJson('Europe PMC', `https://www.ebi.ac.uk/europepmc/webservices/rest/search?format=json&resultType=lite&pageSize=${n}&sort=CITED%20desc&query=${encodeURIComponent(query)}`, { timeoutMs: 8000 });
    return (r.resultList?.result ?? []).filter((a) => a.pmid && a.title).map((a) => ({ pmid: String(a.pmid), title: a.title, cites: a.citedByCount ?? 0, epmcDoi: a.doi ?? null }));
  });
}
