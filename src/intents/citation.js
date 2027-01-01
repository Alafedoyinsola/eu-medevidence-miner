// Bibliographic facts of one named paper: which journal, which year, who wrote it (a research question),
// and whether a citation's title, author, journal, year, DOI and PMID belong together (a fact check).
// Read from the paper's Crossref record and, for the PMID, from PubMed.
import { clip } from '../http.js';
import { crossrefByTitle, crossrefWork, sameTitle, titleKey } from '../sources/crossref.js';
import { articlesFor } from '../sources/pubmed.js';

const ASKS = /\b(?:(?:which|what)\s+(?:\w+\s+)?(?:journal|venue|publication|year|doi|pmid|publisher|volume)|who\s+(?:wrote|authored|are the authors|is the (?:first |lead |corresponding )?author)|when\s+(?:was|did)|(?:first |lead )?authors? of|(?:doi|pmid) (?:of|for)|year (?:of publication|was it))\b/i;
const DOI = /\b10\.\d{4,9}\/[^\s"“”<>?]+/;
const PMID = /\bPMID:?\s*#?(\d{5,9})\b/i;
const FINDS = /\b(?:found|finds|show(?:s|ed|n)?|report(?:s|ed)?|conclud\w+|demonstrat\w+|reduc\w+|increas\w+|suggest\w*|prov(?:es?|ed)|retracted)\b/i;

export const doiIn = (s) => String(s).match(DOI)?.[0].replace(/[.,;:)\]]+$/, '') ?? null;
/** A title in quotation marks, of at least `min` words. */
export function quotedTitle(s, min = 4) {
  const all = [...String(s).matchAll(/[“"]([^“”"]{12,400})[”"]/g)].map((m) => m[1].trim().replace(/[.,;]+$/, ''));
  return all.filter((t) => t.split(/\s+/).length >= min).sort((a, b) => b.length - a.length)[0] ?? null;
}
/** The title a journal question names, quoted or not: "In which journal was X published?" */
export function askedTitle(q) {
  if (!ASKS.test(String(q).replace(/[“"][^“”"]*[”"]/g, ' '))) return null;
  return quotedTitle(q) ?? String(q).match(/^\s*in (?:which|what) (?:\w+ )?(?:journal|venue|year)\s+(?:did|was|were)\s+(?:the (?:paper|article|study)\s+)?(.{30,300}?)\s+(?:appear|first|published|be published|come out)\b/i)?.[1] ?? null;
}

const MONTHS = 'January February March April May June July August September October November December'.split(' ');
export const sayDate = (d) => { const [y, m, dd] = d.split('-'); return m ? `${dd ? `${Number(dd)} ` : ''}${MONTHS[m - 1]} ${y}` : y; };
const people = (w) => { const n = w.authors.map((a) => [a.given, a.family].filter(Boolean).join(' ')); return n.length > 6 ? `${n.slice(0, 5).join(', ')} and ${n.length - 5} others` : n.join(', '); };
const firstDate = (w) => [w.online, w.print, w.date].filter(Boolean).sort((a, b) => a.slice(0, 4).localeCompare(b.slice(0, 4)) || b.length - a.length)[0] ?? null;
const pubmedOf = async (doi) => (await articlesFor(`"${doi}"[doi]`, 1).catch(() => []))[0] ?? null;

/** The work with this title, from Crossref's search or PubMed's title index, whichever finds it first: Crossref is often slow. */
export async function workByTitle(title) {
  const need = (p) => p.then((w) => { if (!w) throw new Error('no match'); return w; });
  return Promise.any([need(crossrefByTitle(title)), need(pubmedByTitle(title))]).catch(() => null);
}

async function pubmedByTitle(title) {
  const words = title.replace(/[^\p{L}\p{N}\s-]/gu, ' ').split(/\s+/).filter((x) => x.length > 3 && !/^(?:with|from|that|this|than|into|after|between|during|using|their|have|been|were|which|among|within|about)$/i.test(x)).slice(0, 12);
  if (words.length < 3) return null;
  const hit = (await articlesFor(words.map((x) => `${x}[ti]`).join(' AND '), 5).catch(() => [])).find((a) => sameTitle(a.title, title));
  if (!hit) return null;
  return (hit.doi ? await crossrefWork(hit.doi).catch(() => null) : null)
    ?? fromPubmed(hit);
}

const fromPubmed = (a) => ({ doi: a.doi, pmid: a.pmid, title: a.title.replace(/\.$/, ''), subtitle: '', journal: a.journal, short: a.journal, authors: a.authors.map((family) => ({ family, given: '' })), date: a.year, online: null, print: null, volume: null, issue: null, page: null, type: 'journal-article', publisher: '', via: 'PubMed' });

/** The work with this DOI: Crossref's record, or PubMed's when Crossref is busy. Null only when Crossref holds none. */
async function workByDoi(doi) {
  try { return await crossrefWork(doi); } catch (err) {
    const a = await pubmedOf(doi);
    if (a?.title) return fromPubmed(a);
    throw err;
  }
}

/** Where and when a named paper was published; null when the question names none, or it is not indexed. */
export async function citationAnswer(question) {
  const title = askedTitle(question);
  const doi = doiIn(question);
  if (!title && !(doi && ASKS.test(question))) return null;
  const w = doi ? await workByDoi(doi) : await workByTitle(title);
  if (!w?.title || !w.doi) return null;
  const pm = await pubmedOf(w.doi);
  const first = firstDate(w);
  const place = [w.volume && `volume ${w.volume}`, w.issue && `issue ${w.issue}`, w.page && `${/[-–]/.test(w.page) ? 'pages' : 'article'} ${w.page}`].filter(Boolean).join(', ');
  const kind = w.type === 'posted-content' ? 'a preprint' : 'published';
  const text = `"${w.title}" ${w.journal ? `appeared in ${w.journal}` : `is ${kind}${w.publisher ? ` by ${w.publisher}` : ''}`}${first ? ` and was first published in ${first.slice(0, 4)}` : ''}.${first?.length > 4 ? ` First publication date: ${sayDate(first)}${w.online === first ? ' (online)' : ''}.` : ''}${place ? ` It is ${place}.` : ''}${w.authors.length ? ` Authors: ${people(w)}.` : ''} DOI: ${w.doi}${pm ? `; PMID: ${pm.pmid}` : ''}. Read from the paper's ${w.via ?? 'Crossref'} record${pm && !w.via ? ' and PubMed' : ''}.`;
  const sources = [`https://doi.org/${w.doi}`, ...(pm ? [pm.url] : [])];
  return { answer: text, brief: clip(`${w.journal || w.publisher}, ${first?.slice(0, 4) ?? 'n.d.'}`, 80), source_count: sources.length, sources, parsed: { paper: w.doi }, as_of: new Date().toISOString().slice(0, 10), ctis: null, isrctn: null };
}

/** What names a work in PubMed: its DOI, or its PMID when the record holds no DOI (many older papers). */
export const idOf = (w) => (w?.doi ? { doi: w.doi } : w?.pmid ? { pmid: w.pmid } : null);
/** The paper whose full title the question quotes, for a question on what it found or who wrote it. */
export async function quotedPaper(question) {
  const t = quotedTitle(question, 6);
  return t ? idOf(await workByTitle(t)) : null;
}

/** What a citation states: title, author, journal, year, DOI, PMID. Null when the claim is not a citation. */
export function parseCitation(claim) {
  const s = String(claim);
  const doi = doiIn(s);
  const pmid = s.match(PMID)?.[1] ?? null;
  const title = quotedTitle(s, 3);
  const rest = s.replace(/[“"][^“”"]*[”"]/g, ' " ').replace(DOI, ' ').replace(PMID, ' ');
  const published = /\b(?:published|appeared|authored|written)\b/i.test(rest);
  if (!((title && (doi || pmid || published)) || ((doi || pmid) && published) || (doi && pmid)) || FINDS.test(rest)) return null;
  const author = rest.match(/^\s*(\p{Lu}[\p{L}'’-]+(?:[ -]\p{Lu}[\p{L}'’-]+)?)(?:,?\s+(?:\p{Lu}\.?-?){1,3}(?=[\s,.:;(])|,?\s+et\s+al\b)/u)?.[1]
    ?? rest.match(/\b(?:by|authors?|(?:credited|attributed) to)\s+(?:Dr\.?\s+)?(?:(?:\p{Lu}\.?\s?|\p{Lu}[\p{L}'’-]+\s+){0,2})(\p{Lu}[\p{L}'’-]+)/u)?.[1] ?? null;
  const journal = rest.match(/\b(?:published|appeared|appears)\s+(?:online\s+|first\s+)?in\s+(?:the\s+journal\s+)?(\p{Lu}[^,.;()"]{2,80}?)(?=\s+(?:in|on|by|with|and has)\b|\s*(?:[,.;()"]|$))/u)?.[1].trim() ?? null;
  const year = rest.match(/\b(?:19|20)\d\d\b/)?.[0] ?? null;
  return { title, author, journal: journal && !/^(?:19|20)\d\d$/.test(journal) && !MONTHS.includes(journal.split(' ')[0]) ? journal : null, year, doi, pmid };
}

const ws = (s) => s.toLowerCase().replace(/^the\s+/, '').match(/[\p{L}\p{N}]+/gu)?.filter((x) => !['of', 'the', 'and', 'in', 'for'].includes(x)) ?? [];
/** "Nat Commun" is Nature Communications: each word may be shortened. */
export function sameJournal(claimed, ...names) {
  const c = ws(claimed);
  return names.filter(Boolean).some((n) => { const x = ws(n); return titleKey(claimed) === titleKey(n) || (c.length === x.length && c.every((k, i) => x[i].startsWith(k) || k.startsWith(x[i]))) || x.map((k) => k[0]).join('') === titleKey(claimed); });
}

/** Each part of the citation against the paper's record, [{ part, ok, say }]. */
export function compareCitation(c, w, byPmid, pmidOf) {
  const out = [];
  const add = (part, ok, say) => out.push({ part, ok, say });
  if (c.title) add('title', sameTitle(c.title, w.title) || sameTitle(c.title, `${w.title} ${w.subtitle ?? ''}`), `the paper's title is "${w.title}"`);
  if (c.author) { const k = titleKey(c.author); add('author', w.authors.some((a) => titleKey(a.family).includes(k) || k.includes(titleKey(a.family) || '\0')), `the authors are ${people(w) || 'not listed'}`); }
  if (c.journal && w.journal) add('journal', sameJournal(c.journal, w.journal, w.short), `it appeared in ${w.journal}`);
  if (c.year) { const ys = [w.online, w.print, w.date].filter(Boolean).map((d) => d.slice(0, 4)); if (ys.length) add('year', ys.includes(c.year), `it was published in ${[...new Set(ys)].join(' / ')}`); }
  if (c.doi) add('DOI', !c.title || out[0].ok, `DOI ${c.doi} belongs to "${w.title}"`);
  if (c.pmid && byPmid) {
    const ok = (byPmid.doi && titleKey(byPmid.doi) === titleKey(w.doi)) || sameTitle(byPmid.title, w.title);
    add('PMID', ok, ok ? `PMID ${c.pmid} is this paper` : `PMID ${c.pmid} belongs to a different paper, "${byPmid.title.replace(/\.$/, '')}" (${byPmid.journal}, ${byPmid.year})${pmidOf ? `; the right PMID is ${pmidOf}` : ''}`);
  }
  return out;
}

/** A citation judged part by part on Crossref and PubMed; null when the claim is no citation or the paper cannot be read. */
export async function citationCheck(claim) {
  const c = parseCitation(claim);
  if (!c) return null;
  const [byDoi, byPmid] = await Promise.all([c.doi ? workByDoi(c.doi) : null, c.pmid ? articlesFor(`${c.pmid}[uid]`, 1).then((a) => a[0] ?? null) : null]);
  const w = byDoi ?? (c.title ? await workByTitle(c.title) : null) ?? (byPmid?.doi ? await workByDoi(byPmid.doi) : null);
  if (!w?.title || !w.doi) return null;
  // a title given without quotation marks is found by the record's own title
  if (!c.title && titleKey(claim).includes(titleKey(w.title))) c.title = w.title;
  const right = c.pmid ? (await pubmedOf(w.doi))?.pmid : null;
  const parts = compareCitation(c, w, byPmid, right);
  if (c.doi && !byDoi) parts.push({ part: 'DOI', ok: false, say: `DOI ${c.doi} is not in Crossref; the paper's DOI is ${w.doi}` });
  if (!parts.length) return null;
  const bad = parts.filter((p) => !p.ok);
  const wrong = (p) => bad.some((b) => b.part === p);
  // asked as one yes-or-no question, every part has to hold
  const asked = /^[^“"]{0,80}\b(?:is|are|was|were|does|did)\b[^]*\?\s*$/i.test(claim);
  const verdict = !bad.length ? 'True' : asked || bad.length === parts.length || (wrong('title') && c.doi) ? 'False' : bad.length === 1 && (wrong('PMID') || wrong('year')) && parts.length > 2 ? 'Mostly True' : 'Mixed';
  const good = parts.filter((p) => p.ok).map((p) => p.part);
  const list = (a) => (a.length > 1 ? `${a.slice(0, -1).join(', ')} and ${a.at(-1)}` : a[0]);
  const first = firstDate(w);
  const reasoning = `${!bad.length ? `The citation is accurate: its ${list(good)} all match the paper's own record.`
    : `${good.length ? `The ${list(good)} ${good.length > 1 ? 'are' : 'is'} correct, but the ${list(bad.map((b) => b.part))} ${bad.length > 1 ? 'are' : 'is'} wrong` : 'The citation does not match the record'}: ${bad.map((b) => b.say).join('; ')}.`} The paper is ${people(w) ? `${people(w)}, ` : ''}"${w.title}"${w.journal ? `, ${w.journal}` : ''}${first ? `, ${first.slice(0, 4)}` : ''}${w.volume ? `, ${w.volume}${w.issue ? `(${w.issue})` : ''}${w.page ? `:${w.page}` : ''}` : ''}, DOI ${w.doi}${right ? `, PMID ${right}` : ''}. Checked against ${w.via ?? 'Crossref'}${c.pmid && !w.via ? ' and PubMed' : ''}.`;
  const sources = [`https://doi.org/${w.doi}`, ...[...new Set([right, c.pmid].filter(Boolean))].map((p) => `https://pubmed.ncbi.nlm.nih.gov/${p}/`)];
  return { claim, verdict, brief: clip(`${verdict}: ${bad.length ? `wrong ${list(bad.map((b) => b.part))}` : 'citation matches its record'}`, 80), answer: `${verdict}. ${reasoning}`, reasoning, sources, checks: parts.map((p) => ({ part: p.part, ok: p.ok })), noRewrite: 'citation' };
}
