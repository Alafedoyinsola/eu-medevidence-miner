// A claim on the record of one RFC: its title, authors, month, status, and what it obsoletes or updates.
// Each part is compared with the RFC Editor's own record. A claim on what the RFC says is left to other checks.
import { clip, getJson, cached } from '../http.js';
import { sameTitle, titleKey } from '../sources/crossref.js';
import { quotedTitle } from './citation.js';

const MONTHS = 'January|February|March|April|May|June|July|August|September|October|November|December';
const STATUS = /\b(internet standard|proposed standard|draft standard|best current practice|informational|experimental|historic)\b/i;
const NAME = "(?:\\p{Lu}\\.[ -]?){1,3}\\p{Lu}[\\p{L}'’-]+|\\p{Lu}[\\p{Ll}'’-]+(?:\\s+\\p{Lu}\\.)?\\s+\\p{Lu}[\\p{L}'’-]+|\\p{Lu}[\\p{Ll}'’-]{2,}";
const BY = new RegExp(`\\b(?:credited to|attributed to|(?:written|authored|edited|published)\\s+by|by|authors?(?:\\s+(?:is|are|was|were))?:?)\\s+((?:${NAME})(?:\\s*(?:,\\s*(?:and\\s+)?|and\\s+|&\\s*)(?:${NAME}))*)`, 'u');
const RELATION = /\b(obsoleted by|updated by|obsoletes|updates)\s+RFC[\s-]?(\d{1,5})\b/gi;
const FILLER = new Set('rfc doi the and with its was were are did does has have had that this which titled entitled called named title status dated date published issued released publication document memo author authors authored written credited attributed edited editor month year from category number under true false correct identified assigned carries carry bears listed recorded official record request for comments'.split(' '));

/** What the claim states of the RFC's record, or null when it names no single RFC. */
export function parseRfc(claim) {
  const s = String(claim);
  const main = s.replace(RELATION, ' ');
  const ids = [...new Set([...main.matchAll(/\bRFC[\s-]?(\d{1,5})\b/gi)].map((m) => String(Number(m[1]))))];
  if (ids.length !== 1) return null;
  const title = quotedTitle(s, 1);
  const bare = main.replace(/[“"][^“”"]*[”"]/g, ' " ').replace(/\b10\.17487\/\S+/gi, ' ');
  const by = bare.match(BY)?.[1] ?? null;
  const when = bare.match(new RegExp(`\\b(${MONTHS})\\s+(?:\\d{1,2},?\\s+)?((?:19|20)\\d\\d)\\b`, 'i')) ?? bare.match(/()\b((?:19|20)\d\d)\b/);
  return {
    id: ids[0], title, authors: by ? by.split(/\s*(?:,\s*and\s+|,|\band\b|&)\s*/).map((x) => x.trim()).filter(Boolean) : [], month: when?.[1] || null, year: when?.[2] ?? null,
    status: bare.match(STATUS)?.[1].toUpperCase() ?? null, relations: [...s.matchAll(RELATION)].map((m) => ({ how: m[1].toLowerCase(), id: m[2] })),
  };
}

/** Words of the claim that none of the parts read account for: with several, it says more than the record holds. */
export function unread(claim, c, title) {
  let s = String(claim).replace(RELATION, ' ').replace(/[“"][^“”"]*[”"]/g, ' ').replace(/\b10\.17487\/\S+/gi, ' ').replace(STATUS, ' ');
  if (!c.title) s = s.replace(new RegExp(String(title).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+'), 'i'), ' ');
  for (const a of c.authors) s = s.replace(a, ' ');
  return s.replace(new RegExp(`\\b(?:${MONTHS})\\b`, 'gi'), ' ').toLowerCase().match(/[a-z]{3,}/g)?.filter((w) => !FILLER.has(w)) ?? [];
}

const plain = (a) => a.replace(/,\s*Ed\.?$/, '').trim();
const surname = (a) => titleKey(plain(a).split(/\s+/).at(-1));
/** "T. Rinne" and "Timo Rinne" are one person; "G. Rinne" is another. */
export const sameAuthor = (x, y) => surname(x) === surname(y) && (!/\s/.test(plain(x)) || !/\s/.test(plain(y)) || plain(x)[0].toLowerCase() === plain(y)[0].toLowerCase());

export function compareRfc(c, r) {
  const out = [];
  const add = (part, ok, say) => out.push({ part, ok, say });
  const names = r.authors.map(plain);
  const who = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0];
  const n = `RFC ${c.id}`;
  if (c.title) add('title', sameTitle(c.title, r.title), `the title of ${n} is "${r.title}"`);
  if (c.authors.length && names.length) add('author', c.authors.every((a) => names.some((b) => sameAuthor(a, b))), `${n} was written by ${who}, not ${c.authors.filter((a) => !names.some((b) => sameAuthor(a, b))).join(' or ')}`);
  if (c.year && r.pub_date) add('date', r.pub_date.includes(c.year) && (!c.month || r.pub_date.toLowerCase().startsWith(c.month.toLowerCase())), `it is dated ${r.pub_date}`);
  if (c.status && r.status) { const was = r.pub_status && r.pub_status !== r.status ? r.pub_status : null; add('status', [r.status, was].includes(c.status), `its status is ${r.status}${was ? ` (${was} when published)` : ''}`); }
  for (const x of c.relations) {
    const held = r[x.how.replace(' ', '_')];
    if (Array.isArray(held)) add(`"${x.how}" entry`, held.some((h) => h.replace(/^RFC0*/, '') === String(Number(x.id))), `the record lists ${held.length ? held.join(', ').replace(/RFC(?=\d)/g, 'RFC ') : 'nothing'} under "${x.how}"`);
  }
  return out;
}

export const rfcRecord = (id) => cached(`rfc|${id}`, 24 * 3600_000, () => getJson('RFC Editor', `https://www.rfc-editor.org/rfc/rfc${id}.json`, { timeoutMs: 8000 }));

/** The claim judged part by part on the RFC Editor's record; null when it is no such claim, or says more than the record holds. */
export async function rfcCheck(claim, read = rfcRecord) {
  const c = parseRfc(claim);
  if (!c) return null;
  const r = await read(c.id);
  if (!r?.title || !Array.isArray(r.authors)) return null;
  const left = unread(claim, c, r.title);
  const said = !c.title && titleKey(claim).includes(titleKey(r.title));
  if (said) c.title = r.title;
  if (left.length > 1) return null;
  const parts = compareRfc(c, r);
  if (!parts.length) return null;
  const list = (a) => (a.length > 1 ? `${a.slice(0, -1).join(', ')} and ${a.at(-1)}` : a[0]);
  const bad = parts.filter((p) => !p.ok), good = parts.filter((p) => p.ok).map((p) => p.part);
  const verdict = bad.length ? 'False' : 'True';
  const reasoning = `${bad.length ? `${bad.map((b) => b.say).join('; ').replace(/^./, (x) => x.toUpperCase())}.${good.length ? ` The ${list(good)} ${good.length > 1 ? 'are' : 'is'} right, but the claim as a whole is not.` : ''}`
    : `The ${list(good)} ${good.length > 1 ? 'all match' : 'matches'} the RFC Editor's record.`} RFC ${c.id} is "${r.title}", by ${r.authors.map(plain).join(', ')}, ${r.pub_date}, status ${r.status}. Checked against the RFC Editor's own record.`;
  return { claim, verdict, brief: clip(`${verdict}: ${bad.length ? `wrong ${list(bad.map((b) => b.part))}` : `RFC ${c.id} record matches`}`, 80), answer: `${verdict}. ${reasoning}`, reasoning, sources: [`https://www.rfc-editor.org/info/rfc${c.id}`, `https://doi.org/${r.doi ?? `10.17487/RFC${c.id.padStart(4, '0')}`}`], checks: parts.map((p) => ({ part: p.part, ok: p.ok })), noRewrite: 'citation' };
}
