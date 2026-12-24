// arXiv preprints (computing, physics, mathematics, engineering), each read with its abstract.
import { cached, getText } from '../http.js';

const clean = (s) => String(s ?? '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

export function parseArxiv(xml) {
  return xml.split('<entry>').slice(1).map((e) => {
    const t = (name) => clean(e.match(new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`))?.[1]);
    return { title: t('title'), year: t('published').slice(0, 4), abstract: t('summary'), url: t('id').replace(/^http:/, 'https:') };
  }).filter((p) => p.title && p.abstract);
}

/** Papers stating every one of `terms` (and, when given, at least one of `any`), most relevant first. */
export async function arxivPapers(terms, any = [], max = 15) {
  const all = (xs, join) => xs.map((x) => `all:${encodeURIComponent(x)}`).join(join);
  const q = all(terms, '+AND+') + (any.length ? `+AND+%28${all(any, '+OR+')}%29` : '');
  return cached(`arx|${max}|${q}`, 24 * 3600_000, async () => parseArxiv(await getText('arXiv', `https://export.arxiv.org/api/query?max_results=${max}&sortBy=relevance&search_query=${q}`, { timeoutMs: 6000 })));
}
