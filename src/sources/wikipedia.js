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

/**
 * Wikipedia says "too busy" in a reply that otherwise looks like a good one. Read as "nothing found" it
 * would be kept for hours, so it is asked again, and then thrown: a thrown answer is never kept.
 */
export async function steady(ask, waits = [400, 1200]) {
  for (let i = 0; ; i++) {
    const r = await ask();
    if (!/busy|ratelimit|maxlag|readonly|internal_api_error|timeout/i.test(r?.error?.code ?? '')) return r;
    if (i >= waits.length) throw Object.assign(new Error(`Wikipedia: ${r.error.code}`), { upstream: true, busy: true });
    await new Promise((go) => setTimeout(go, waits[i]));
  }
}
/** A search still refused after that finds nothing this once, and is tried afresh for the next question. */
const thisOnce = (err) => { if (!err.busy) throw err; console.error(`search passed over: ${err.message}`); return []; };

/** Without the articles on a subject's use in fiction, unless the query is about that: "Fictional planets of the Solar System" says nothing of real ones. */
export const factual = (query, titles) => (/\b(?:fiction\w*|novels?|films?|movies?|comics?|popular culture|characters?|series|story|stories)\b/i.test(query) ? titles
  : titles.filter((t) => !/^(?:lists? of )?fictional\b|\bin (?:science )?fiction$|\bin popular culture$/i.test(t)));

/** Titles of the best-matching articles for a free-text query. */
export async function search(query, limit = 3) {
  return cached(`wks|${limit}|${query}`, 12 * 3600_000, async () => {
    const r = await steady(() => getJson('Wikipedia', `${API}?action=query&list=search&format=json&formatversion=2&srlimit=${limit}&srsearch=${encodeURIComponent(query)}`));
    return (r.query?.search ?? []).map((s) => s.title);
  }).then((found) => factual(query, found)).catch(thisOnce);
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
      const r = await steady(() => getJson('Wikipedia', `${API}?action=query&prop=pageprops&ppprop=disambiguation&redirects=1&format=json&formatversion=2&titles=${encodeURIComponent(t)}`));
      const p = r.query?.pages?.[0];
      return p && !p.missing && !p.invalid && !p.pageprops ? p.title : null;
    }).catch(() => null);
    if (hit) return hit;
  }
  return (await search(name, 1))[0] ?? null;
}

const RELEASED = /^\s*(?:the\s+(?:album|song|single|EP|film|movie|record)\s+)?["“'‘]?(.{1,80}?)["”'’]?(?:,?\s+by\s+(\p{Lu}[^,]{1,60}?))?,?\s+(?:was|were|is|are)\s+(?:(?:an?|the)\s+(?:[\p{L}-]+\s+){0,4}?(?:by\s+(\p{Lu}[^,]{1,60}?),?\s+)?)?(?:(?:first|originally|officially)\s+)?(?:released|issued)\b(?!\s+from\b)(?:.*?\b(?:by|through|via|on)\s+(\p{Lu}[\p{L}\d&.' -]{1,50}?)(?=\s+(?:in|on)\s+[\p{L}\d ,]*\d|[.,;]|$))?/iu;
/** For a claim that something was released: { work, artist, label }, else null. */
export function releaseClaim(claim) {
  const m = String(claim).trim().match(RELEASED);
  if (!m || !/^[\p{Lu}\d]/u.test(m[1]) || /\b(?:not|never)\b/i.test(m[1])) return null;
  return { work: m[1].trim(), artist: (m[2] ?? m[3])?.trim() ?? null, label: m[4]?.trim() ?? null };
}
const bare = (t) => t.replace(/\s*\([^)]*\)$/, '').replace(/^the\s+/i, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/**
 * Articles titled by the very work a release claim names, the artist's own first. A work may share
 * its name with its maker ("Keith Urban", the 1999 album) or nearly with another ("Get Close").
 */
export async function workTitles(claim) {
  const r = releaseClaim(claim);
  if (!r) return [];
  const ask = `intitle:"${r.work.replace(/^the\s+/i, '').replace(/"/g, '')}"`;
  // a name borne by many songs' titles hides the album called just that, unless albums are asked for
  const found = [...new Set((await Promise.all([search(`${ask} ${r.artist ?? r.label ?? ''}`.trim(), 8), r.artist ? [] : search(`${ask} album ${r.label ?? ''}`.trim(), 8).catch(() => [])])).flat())];
  const by = r.artist?.toLowerCase();
  const rank = (t) => (by && t.toLowerCase().includes(by) ? 0 : 2) + (/\((?:[^)]*\s)?(?:album|EP)\)$/i.test(t) ? 0 : 1);
  return found.filter((t) => bare(t) === bare(r.work) && t.toLowerCase() !== by).map((t, i) => ({ t, i }))
    .sort((a, b) => rank(a.t) - rank(b.t) || a.i - b.i).slice(0, 3).map((x) => x.t);
}
/** May an article be used to judge a release claim? Only one on something the claim names, that also names the artist. */
export function fitsRelease(claim, title, text) {
  const r = releaseClaim(claim);
  if (!r) return true;
  const said = ` ${bare(`${claim} `)} `;
  return said.includes(` ${bare(title)} `) && (!r.artist || text.toLowerCase().includes(r.artist.toLowerCase()));
}

/** Plain text of an article (redirects followed), capped; null when there is no such page. */
export async function articleText(title) {
  return cached(`wkt|${title}`, 24 * 3600_000, async () => {
    const r = await steady(() => getJson('Wikipedia', `${API}?action=query&prop=extracts&explaintext=1&exsectionformat=plain&redirects=1&format=json&formatversion=2&titles=${encodeURIComponent(title)}`));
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
    const r = await steady(() => getJson('Wikipedia', `${API}?action=parse&prop=text&redirects=1&format=json&formatversion=2&page=${encodeURIComponent(title)}`));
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
