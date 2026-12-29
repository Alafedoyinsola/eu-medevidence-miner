// Cryptology ePrint Archive, where most work on proof systems, encryption and signatures appears first.
// Titles are searched in a list made from the archive's OAI-PMH feed (metadata is CC-0; its search pages
// are closed to programs), and only the abstracts needed are read, live, from the same feed.
import fs from 'node:fs';
import { cached, getText } from '../http.js';

let list = null;
const flat = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const load = () => (list ??= fs.readFileSync(new URL('../data/eprint.tsv', import.meta.url), 'utf8').split('\n').filter(Boolean).map((l) => { const [id, title] = l.split('\t'); return { id, title, flat: ` ${flat(title)} ` }; }));
const un = (s) => String(s ?? '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

export function parseRecord(xml) {
  const id = xml.match(/eprint\.iacr\.org\/(\d{4}\/\d+)<\/dc:identifier>/)?.[1];
  const t = (name) => un(xml.match(new RegExp(`<dc:${name}>([\\s\\S]*?)</dc:${name}>`))?.[1]);
  return id && t('title') ? { title: t('title'), year: id.slice(0, 4), abstract: t('description'), url: `https://eprint.iacr.org/${id}`, via: 'IACR ePrint' } : null;
}
const read = (id) => cached(`ep|${id}`, 7 * 24 * 3600_000, async () => parseRecord(await getText('IACR ePrint', `https://eprint.iacr.org/oai?verb=GetRecord&metadataPrefix=oai_dc&identifier=oai:eprint.iacr.org:${id}`, { timeoutMs: 6000 })));

/** The archive's entry with this title (its first or last part may be missing on either side: "Halo: Recursive Proof ..."). */
export function byTitle(title, all = load()) {
  const t = flat(title);
  if (t.length < 8) return null;
  return all.find((p) => p.flat.trim() === t) ?? (t.length > 24 ? all.find((p) => { const [a, b] = [p.flat, ` ${t} `]; return Math.min(a.length, b.length) > 26 && (a.startsWith(b) || b.startsWith(a) || a.endsWith(b) || b.endsWith(a)); }) : null) ?? null;
}

const stem = (w) => (w.length > 5 ? w.replace(/(?:ations?|ating|ated|ates?|ively|ive|ion|ing|ed|es|s)$/, '') : w.replace(/s$/, ''));
/** Titles naming at least two of the key words, those with the rarer words first. */
export function byWords(words, max = 8, all = load()) {
  const ws = [...new Set(words.map((w) => stem(flat(w))).filter((w) => w.length > 2))];
  const hits = ws.map((w) => new Set(all.filter((p) => p.flat.includes(` ${w}`) || (w === 'snark' && p.flat.includes('snark'))).map((p) => p.id)));
  const weight = hits.map((h) => Math.log(1 + all.length / (1 + h.size)));
  return all.map((p) => ({ p, n: hits.filter((h) => h.has(p.id)).length, v: hits.reduce((s, h, i) => s + (h.has(p.id) ? weight[i] : 0), 0) }))
    .filter((x) => x.n >= Math.min(2, ws.length)).sort((a, b) => b.v - a.v || Number(b.p.id.slice(0, 4)) - Number(a.p.id.slice(0, 4))).slice(0, max).map((x) => x.p);
}

export const CRYPTO = /\b(?:zk\w*|snarks?|starks?|zero[- ]knowledge|cryptograph\w*|cryptanaly\w*|rollups?|encrypt\w*|homomorphic|post[- ]quantum|multi[- ]?party computation|mpc|(?:digital|threshold|ring|blind|aggregate|group|bls|schnorr|ecdsa) signatures?|commitment schemes?|proof[- ]carrying|verifiable (?:computation|delay|random)\w*|hash functions?|elliptic curves?|lattice-based|secret sharing|key exchange)\b/i;

/** Up to `max` papers with abstracts: the ones whose titles are given and really exist there, then by key words. */
export async function eprintPapers(titles, words, max = 5, about = null) {
  const named = titles.map((t) => byTitle(t)).filter(Boolean);
  const picked = [...new Map([...named, ...byWords(words, named.length > 1 ? 3 : max)].map((p) => [p.id, p])).values()].slice(0, max + 1);
  const got = await Promise.all(picked.map((p) => read(p.id).catch((e) => { console.error(`IACR ePrint failed: ${e.message}`); return null; })));
  // found by key words alone, a paper must also be on the setting asked about
  const sure = new Set(named.map((p) => p.id));
  return got.filter((p, i) => p && p.abstract.length > 100 && (!about || sure.has(picked[i].id) || about.test(`${p.title} ${p.abstract}`))).slice(0, max);
}
