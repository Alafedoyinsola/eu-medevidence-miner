// English Wikipedia (MediaWiki Action API): search, plain article text, and the lists of common
// misconceptions, each entry of which opens with the correct statement of a popular myth.
import { powers } from './powers.js';
import { cached, getJson } from '../http.js';

const API = 'https://en.wikipedia.org/w/api.php';

export const MYTH_PAGES = [
  'List of common misconceptions about science, technology, and mathematics',
  'List of common misconceptions about history',
  'List of common misconceptions about arts and culture',
  'List of common misconceptions about the Middle Ages',
];

export const pageUrl = (title) => `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`;

/** Titles of the best-matching articles for a free-text query. */
export async function search(query, limit = 3) {
  return cached(`wks|${limit}|${query}`, 12 * 3600_000, async () => {
    const r = await getJson('Wikipedia', `${API}?action=query&list=search&format=json&formatversion=2&srlimit=${limit}&srsearch=${encodeURIComponent(query)}`);
    return (r.query?.search ?? []).map((s) => s.title);
  });
}

/**
 * The article titled exactly by a name ("Statue of Liberty", redirects followed, disambiguation
 * pages skipped), else the top search hit for it: search alone can rank "Replicas of the Statue of
 * Liberty" first.
 */
export async function titleFor(name) {
  const tries = [...new Set([name, name.replace(/^the\s+/i, '')])].filter((t) => t.length > 1);
  for (const t of tries) {
    const hit = await cached(`wkx|${t}`, 24 * 3600_000, async () => {
      const r = await getJson('Wikipedia', `${API}?action=query&prop=pageprops&ppprop=disambiguation&redirects=1&format=json&formatversion=2&titles=${encodeURIComponent(t)}`);
      const p = r.query?.pages?.[0];
      return p && !p.missing && !p.invalid && !p.pageprops ? p.title : null;
    }).catch(() => null);
    if (hit) return hit;
  }
  return (await search(name, 1))[0] ?? null;
}

/** Plain text of an article (redirects followed), capped; null when there is no such page. */
export async function articleText(title) {
  return cached(`wkt|${title}`, 24 * 3600_000, async () => {
    const r = await getJson('Wikipedia', `${API}?action=query&prop=extracts&explaintext=1&exsectionformat=plain&redirects=1&format=json&formatversion=2&titles=${encodeURIComponent(title)}`);
    const p = r.query?.pages?.[0];
    if (!p || p.missing || !p.extract) return null;
    // stop before reference-only sections
    const text = p.extract.split(/\n(?:See also|References|Notes|Further reading|External links|Bibliography|Sources)\n/)[0];
    return { title: p.title, text: text.slice(0, 80000), url: pageUrl(p.title) };
  });
}

const plain = (html) => powers(html).replace(/<(style|script|sup)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

/** The data tables in an article's HTML, each a list of rows, cells joined by " | ". */
export function tablesIn(html) {
  return [...String(html).matchAll(/<table\b[^>]*class="[^"]*\bwikitable\b[^"]*"[^>]*>([\s\S]*?)<\/table>/gi)].map((t) => [...t[1].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)]
    .map((r) => [...r[1].matchAll(/<t[hd]\b[^>]*>([\s\S]*?)(?=<\/t[hd]>|<t[hd]\b|$)/gi)].map((c) => plain(c[1])).join(' | '))
    .filter((r) => /[\p{L}\p{N}]/u.test(r))).filter((rows) => rows.length > 1);
}

/** An article's data tables, which articleText leaves out: a standard's levels are often given only there. */
export async function articleTables(title) {
  return cached(`wktab|${title}`, 24 * 3600_000, async () => {
    const r = await getJson('Wikipedia', `${API}?action=parse&prop=text&redirects=1&format=json&formatversion=2&page=${encodeURIComponent(title)}`);
    return tablesIn(r.parse?.text ?? '');
  });
}

/** Every misconception entry (one paragraph each) with the page it is on. */
export async function misconceptions() {
  return cached('wk|myths', 24 * 3600_000, async () => {
    const out = [];
    for (const t of MYTH_PAGES) {
      const a = await articleText(t).catch(() => null);
      if (!a) continue;
      for (const p of a.text.split('\n')) if (p.trim().length > 60) out.push({ text: p.trim(), page: a.title, url: a.url });
    }
    if (!out.length) throw Object.assign(new Error('Wikipedia: misconception lists could not be read'), { upstream: true });
    return out;
  });
}
