// A claim the rule-based checks could not settle, read by a language model. The miner fetches the
// evidence itself (Wikipedia articles about the claim, plus whatever the rule-based checks found in
// EMA, FDA or PubMed records), numbers it, and asks the model for a verdict that cites it. The model
// writes the verdict; it never fetches anything, and a verdict it cannot ground is labelled as such.
import { cached, clip } from '../http.js';
import { chat, llmModel } from '../sources/llm.js';
import { irsEvidence } from '../sources/irs.js';
import { whoFigures } from '../sources/who.js';
import { articleTables, articleText, fitsRelease, misconceptions, releaseClaim, search, titleFor, workTitles } from '../sources/wikipedia.js';

/** Grouped citations one by one: "[1, 2, 6]" and "[2-4]" become "[1][2][6]" and "[2][3][4]". */
export const splitCites = (text) => String(text).replace(/\[(\d{1,2}(?:\s*[,;\u2013-]\s*\d{1,2})+)\]/g, (_, g) => g.split(/\s*[,;]\s*/).flatMap((x) => {
  const [a, b] = x.split(/\s*[\u2013-]\s*/).map(Number);
  return b > a ? Array.from({ length: b - a + 1 }, (_, i) => a + i) : b ? [a, b] : [a];
}).map((n) => `[${n}]`).join(''));

export const VERDICTS = ['True', 'Mostly True', 'Mixed', 'Misleading', 'Mostly False', 'False', 'Unverified'];

const STOP = new Set('the a an and or of in on at to for by with from is are was were be been being has have had it its this that these those as than then into about over under not no yes their his her they he she we you i our your which who whom what when where why how also more most less least very can could would should may might will shall do does did'.split(' '));
const words = (s) => (String(s).toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => !STOP.has(w) && (w.length > 2 || /\d/.test(w)));
const sentences = (t) => t.replace(/\s+/g, ' ').split(/(?<=[.!?])\s+(?=[A-Z0-9"“(])/);

const DIMENSIONS = [
  [/\b(?:taller|shorter|higher|lower|tallest|shortest|highest|height|tall)\b/i, ['height', 'tall', 'feet', 'metres', 'meters', 'elevation']],
  [/\b(?:longer|longest|length|long)\b/i, ['length', 'long', 'kilometres', 'kilometers', 'miles']],
  [/\b(?:older|newer|oldest|newest|earlier|later|before|after)\b/i, ['built', 'completed', 'founded', 'opened', 'established', 'constructed', 'dedicated']],
  [/\b(?:larger|smaller|bigger|largest|smallest|biggest)\b/i, ['area', 'size', 'square', 'population', 'mass']],
  [/\b(?:narrow(?:er|est)?|wide(?:r|st)?|broad(?:er)?|width|deep(?:er|est)?|shallow(?:er|est)?|depth|navigable|(?:big|large|small) enough)\b/i, ['wide', 'width', 'deep', 'depth', 'deepened', 'channel', 'feet', 'navigable', 'navigation']],
  [/\b(?:ships?|vessels?|boats?|barges?)\b/i, ['shipping', 'vessels', 'barge', 'navigation', 'port']],
  [/\b(?:production|output|yields?|produc(?:ed|es|ing))\b/i, ['produced', 'production', 'yielded', 'output', 'ounces', 'tonnes', 'tons', 'barrels']],
  [/\b(?:hot(?:ter|test)?|cold(?:er|est)?|warm(?:er|est)?|cool(?:er|est)?|temperatures?)\b/i, ['temperature', 'temperatures', 'celsius', 'kelvin', 'fahrenheit', 'degrees', 'hot', 'surface']],
  [/\b(?:revers(?:ed|ible|al)|undone|refund(?:ed|able)?|charged? ?back|clawed back)\b/i, ['irreversible', 'irrevocable', 'chargeback', 'chargebacks', 'final']],
  [/\b(?:heavier|lighter|heaviest|weighs|weight)\b/i, ['weight', 'weighs', 'tonnes', 'tons', 'mass']],
];

const TASK = /^\s*(?:please\s+)?(?:analy[sz]e|compare|assess|evaluate|examine|explain|describe|discuss|investigate|explore|identify|outline|review|summari[sz]e|research|find|list)\s+(?:the\s+)?/i;
/** The names a question is about, without its instruction word or a bracketed abbreviation. */
export const namesIn = (q) => [...new Set(q.replace(TASK, '').replace(/\s*\([A-Z][A-Z\d-]+\)/g, '').match(/\b[A-Z][\p{L}\d'’-]+(?:\s+(?:(?:of|the|de|van|von|da|and|&)\s+)*[A-Z][\p{L}\d'’-]+)+/gu) ?? [])];

/** The table rows closest to the claim, under their table's opening rows (its caption and headings). */
export function tableEvidence(tables, claim, max = 900) {
  const cw = new Set(words(claim));
  // figures count too, short ones included ("Level 4", "8 kV")
  const nums = new Set(claim.match(/\d+(?:\.\d+)?/g) ?? []);
  const score = (r) => new Set(words(r).filter((w) => cw.has(w) && !/^\d/.test(w))).size + new Set((r.match(/\d+(?:\.\d+)?/g) ?? []).filter((n) => nums.has(n))).size;
  const best = tables.map((rows) => {
    const body = rows.slice(3).map((r, i) => ({ r, i, n: score(r) }));
    const top = body.filter((x) => x.n).sort((a, b) => b.n - a.n || a.i - b.i).slice(0, 5).sort((a, b) => a.i - b.i);
    return { n: score(rows.slice(0, 3).join(' ')) + Math.max(0, ...top.map((x) => x.n)), rows: [...rows.slice(0, 3), ...top.map((x) => x.r)] };
  }).filter((t) => t.n >= 2).sort((a, b) => b.n - a.n)[0];
  return best ? clip(`Table: ${best.rows.map((r) => clip(r, 220)).join(' ; ')}`, max) : '';
}

// sentences that say what followed from something, or what it is remembered for
const WEIGHT = /\b(?:influenced|legacy|inspired|paved the way|foundations? (?:of|for)|cornerstone|turning point|precedent|significan(?:t|ce) (?:of|because|for|as)|importan(?:t|ce) (?:of|because|as)|regarded as|considered (?:to be )?(?:one|the|an?)|led to the|for the first time)\b/i;

// what a theory or invention is good for, and what bore it out: "GPS must account for relativistic effects in order to work"
const USES = /\b(?:GPS|Global Positioning|in order to work|practical (?:use|application|importance)s?|(?:is|are) (?:now )?(?:widely|commonly|routinely) used|(?:has|have|find|found|finds) (?:many |numerous |wide |important )?applications?)\b/i;
const PROOF = /\b(?:predict\w*|theor(?:y|ies)|hypothes[ie]s|effects?)\b.{0,120}\b(?:confirmed|verified|validated)\b.{0,40}\b(?:by|in|with|tests?|experiments?|observations?)\b/i;
/** One sentence on practical use and one on what confirmed it, where an article has them. */
export function usesOf(list) {
  const use = list.find((s) => USES.test(s)), proof = list.find((s) => s !== use && PROOF.test(s));
  return [proof, use].filter(Boolean);
}

/** What a question on significance is about: "biodiversity" in "Why is biodiversity important to farmers?". */
export const matterOf = (q) => {
  const s = String(q).replace(/[?!.]+\s*$/, '');
  return (s.match(/\bwh(?:y|at makes?)\s+(?:(?:is|are|was|were|does|do|did)\s+)?(.+?)\s+(?:(?:considered|regarded as|historically|so|such an?|an?|very)\s+)*(?:important|significant)\b/i)?.[1]
    ?? s.match(/\b(?:significance|importance|legacy|impact|influence|effects?)\s+of\s+(.+?)(?:\s+(?:in|on|to|for|today|during)\b.*)?$/i)?.[1] ?? s).replace(/^(?:the|an?)\s+/i, '').trim();
};

// "ships" and "shipping", "dredged" and "dredging" are one word here
const root = (w) => (/^\d/.test(w) || w.length < 5 ? w.replace(/s$/, '') : w.replace(/(?:ping|ing|ed|es|s)$/, ''));

/**
 * The sentences closest to a claim. The article's own name is in most of its sentences, so it counts
 * once at most and never alone: what is said about the subject decides. `extra` holds the words that
 * state what the claim measures, and among sentences that share them one with a figure leads.
 */
export function closest(list, claim, title, extra = [], max = 4) {
  const own = new Set(words(title.replace(/\s*\(.*\)$/, '')).map(root));
  const said = new Set(words(claim).map(root));
  const about = new Set([...said].filter((w) => !own.has(w)));
  const more = new Set(extra.map(root).filter((w) => !own.has(w) && !about.has(w)));
  return list.map((s, i) => {
    const ws = new Set(words(s).map(root));
    const hits = [...about].filter((w) => ws.has(w)).length;
    const side = [...more].filter((w) => ws.has(w)).length;
    const named = [...own].some((w) => said.has(w) && ws.has(w)) ? 1 : 0;
    const n = hits + Math.min(side, 3) * 0.75 + (hits || side ? named * 0.5 : 0) + (side && /\d/.test(s) ? 0.5 : 0);
    return { s, i, n, ok: hits + side + named >= 2 && hits + side > 0 };
  }).filter((x) => x.ok).sort((a, b) => b.n - a.n || a.i - b.i).slice(0, max).map((x) => x.s);
}

// "When was the Land Rover Defender first built?": the sentence that dates it may share no other word with the question
const WHEN = /^\s*(?:(?:in|on)\s+)?(?:when|(?:what|which)\s+(?:year|date|day|month|decade))\b/i;
export const asksWhen = (q) => WHEN.test(q);
const BEGAN = /\b(?:began|begun|started|introduced|launched|unveiled|debuted|built|constructed|completed|founded|established|created|invented|published|released|opened|renamed|entered (?:production|service)|production)\b/i;
/** Sentences that date a beginning, an opening or a renaming, those on the thing asked about first. */
export function datedSentences(list, claim, title, max = 5) {
  const own = words(title).filter((w) => words(claim).includes(w));
  return list.map((s, i) => ({ s, i, n: (/\b(?:began|first|original\w*|introduced|entered)\b/i.test(s) ? 1 : 0) + (/\bproduction\b/i.test(s) ? 0.5 : 0) + own.filter((w) => words(s).includes(w)).length / Math.max(1, own.length) }))
    .filter((x) => /\b(?:1\d{3}|20\d\d)\b/.test(x.s) && BEGAN.test(x.s) && x.n >= 1).sort((a, b) => b.n - a.n || a.i - b.i).slice(0, max).map((x) => x.s);
}

// "Australia produced more gold than China": the articles on each country's own output say who leads
const OUTPUT = /\b(\p{Lu}[\p{L}'’-]+(?:\s+\p{Lu}[\p{L}'’-]+)*)\s+(?:\w+\s+)?(?:produce[sd]?|mine[sd]?|producing|mining)\s+(?:more|less|as much|the most)\s+([a-z]+(?: ore)?)\s+than\s+(?:the\s+)?(\p{Lu}[\p{L}'’-]+(?:\s+\p{Lu}[\p{L}'’-]+)*)/u;
/** Titles of the articles that settle a claim on which of two countries produces more of something. */
export function outputTitles(claim) {
  const m = String(claim).match(OUTPUT);
  return m ? [m[3], m[1]].flatMap((c) => [`${m[2][0].toUpperCase()}${m[2].slice(1)} mining in ${c}`, `${m[2][0].toUpperCase()}${m[2].slice(1)} production in ${c}`]) : [];
}

// "A bolt of lightning is hotter than the surface of the Sun" compares lightning and the Sun
const COMPARES = /^(.{2,60}?)\s+(?:is|are|was|were|has|have|had|weighs?|lives?|runs?|grows?)\s+(?:\w+\s+){0,2}?(?:(?:more|less|fewer)\s+[\w-]+(?:\s+[\w-]+)?|[a-z]{2,}er(?:\s+[a-z]+)?)\s+than\s+(?:(?:that|those)\s+of\s+)?(.{2,60}?)(?:\s+(?:in|by|at|on|during|since|as of)\s+.*)?[.?!]*$/i;
const HEAT = /\b(?:hot|cold|warm|cool)(?:t?er|t?est)?\b|\btemperatures?\b/i;
const DEGREES = /\d\s?°\s?[CF]\b|\d\s?K\b|\bkelvins?\b|\bdegrees (?:Celsius|Fahrenheit)\b/;
/** Sentences that state a temperature, those naming the thing itself first: they may not use the word. */
export function heatSentences(list, title, max = 2) {
  const own = words(title.replace(/\s*\(.*\)$/, '')).map(root);
  return list.map((s, i) => ({ s, i, n: own.filter((w) => words(s).map(root).includes(w)).length + (/\btemperatures?\b|\bheat\w*|\bas hot\b/i.test(s) ? 1 : 0) + (/\b(?:surface|plasma|channel|average|mean)\b/i.test(s) ? 0.5 : 0) }))
    .filter((x) => DEGREES.test(x.s)).sort((a, b) => b.n - a.n || a.i - b.i).slice(0, max).map((x) => x.s);
}
const PART = /^(?:(?:average|mean|total|maximum|surface)\s+)*(?:surface|core|bolt|flash|strike|temperature|height|population|area|size|mass|weight|length|depth|speed|volume|diameter|gravity|top|centre|center)\s+of\s+(?:an?\s+|the\s+)?/i;
/** The two things a claim compares, as an encyclopedia names them, or [] when it compares nothing. */
export function compared(claim) {
  const m = String(claim).trim().match(COMPARES);
  return m ? [m[1], m[2]].map((x) => x.trim().replace(/^(?:an?|the)\s+/i, '').replace(PART, '').replace(/^./, (c) => c.toUpperCase())) : [];
}

/** Whether an article is on one of the two things a claim compares: it is never there by chance. */
export const ownArticle = (claim, title) => { const t = words(title.replace(/^Wikipedia: |\s*\(.*\)$/g, '')).join(' '); return compared(claim).some((p) => words(p).join(' ') === t); };
const SIZED = /\b(?:taller|shorter|higher|lower|longer|deeper|wider)\b/i;
/** A claim that one thing is taller or longer than another: settled by a length of each. */
export const sizeClaim = (claim) => SIZED.test(claim) && compared(claim).length === 2;
const LENGTH = /(?<![\d.,])(\d[\d,]*(?:\.\d+)?)[\s-]*(metres?|meters?|m|feet|foot|ft)\b(?![²³])/gi;
/** A table's rows that give the size of the whole thing, those on its full height or length first. */
export function sizeRows(tables, max = 3) {
  const rank = (r) => (/\b(?:total|overall|full|ground level|tip|above ground|entire)\b/i.test(r) ? 2 : 0) + (/\b(?:height|length|tall|long|depth|width)\b/i.test(r) ? 1 : 0);
  const rows = tables.flat().filter((r) => r.length < 200 && r.search(LENGTH) >= 0).map((r, i) => ({ r, i, n: rank(r) })).filter((x) => x.n).sort((a, b) => b.n - a.n || a.i - b.i).slice(0, max);
  return rows.length ? `Table: ${rows.map((x) => x.r).join(' ; ')}` : '';
}
/** For such a claim: the lengths the passages state, each in metres and in feet, so that none has to be converted by the model. */
export function unitNote(claim, ev) {
  if (!sizeClaim(claim)) return '';
  const say = (n) => (n >= 100 ? Math.round(n) : Math.round(n * 10) / 10).toLocaleString('en-US');
  const lines = ev.map((e, i) => {
    const seen = new Set();
    for (const [all, n, u] of e.text.matchAll(LENGTH)) {
      const v = Number(n.replace(/,/g, '')), metric = /^m/i.test(u);
      if (v > 0 && seen.size < 6) seen.add(`${all.trim()} = ${metric ? `${say(v / 0.3048)} ft` : `${say(v * 0.3048)} m`}`);
    }
    return seen.size ? `[${i + 1}] ${[...seen].join('; ')}` : '';
  }).filter(Boolean);
  return lines.length ? `\n\nLengths in the passages, converted by this service (use these to give both things in the same unit; cite the thing's own article where it states the figure):\n${lines.join('\n')}` : '';
}

const stemOf = (w) => w.replace(/(?:ies|ing|ed|es|s)$/, '').slice(0, 7);
/** How much of a claim's wording a text shares, from 0 to 1. */
export function shared(claim, text) {
  const ws = [...new Set(words(claim).map(stemOf))].filter((w) => w.length > 2), hay = new Set(words(text).map(stemOf));
  return ws.length ? ws.filter((w) => hay.has(w)).length / ws.length : 0;
}
/** Entries of Wikipedia's misconception lists that may be about the claim, worded otherwise ("stick their heads in the sand"). */
export function nearMyths(claim, entries) {
  return entries.map((e) => ({ e, v: shared(claim, sentences(e.text).slice(0, 2).join(' ')) })).filter((x) => x.v >= 0.5).sort((a, b) => b.v - a.v).slice(0, 2)
    .map(({ e }) => ({ title: `Wikipedia: ${e.page}`, url: e.url, text: clip(e.text, 900) }));
}

/** A claim's own designations: "SHA-256", "AES-128", "IPv6", "GPT-4", also as its first word. */
export const designations = (claim) => [...new Set(String(claim).match(/(?<![\p{L}\d-])(?=[\p{L}\d.\/-]*\d)(?=(?:[\p{L}\d.\/-]*\p{Lu}){2})\p{Lu}[\p{L}\d]*(?:[-\/.]?[\p{L}\d]+)*(?![\p{L}\d])/gu) ?? [])].slice(0, 2);

const MONEY = "(?:rupee|rupiah|dollar|euro|pound|peso|franc|leu|lev|krona|krone|kr\u00f3na|koruna|z\u0142oty|zloty|forint|yen|yuan|renminbi|won|baht|ringgit|dong|lira|dinar|dirham|riyal|rial|shekel|rand|naira|cedi|shilling|birr|kwacha|pula|real|sol|bol\u00edvar|quetzal|lempira|c\u00f3rdoba|col\u00f3n|guaran\u00ed|ruble|rouble|hryvnia|tenge|som|som|manat|lari|dram|taka|kyat|kip|riel|tugrik|afghani|escudo|metical|kwanza|dalasi|leone|ariary|lek|denar|gourde|balboa|pa\u02bbanga|tala|vatu|kina)s?";
/** For a claim on what money a country uses: { money, country }, else null. */
export function currencyClaim(claim) {
  const money = claim.match(new RegExp(`\\b(\\p{Lu}[\\p{L}-]+\\s+(?:new\\s+)?${MONEY})(?![\\p{L}])`, 'u'))?.[1] ?? claim.match(new RegExp(`(?:currency|uses?|using|used)\\b.{0,30}?\\b(${MONEY})(?![\\p{L}])`, 'u'))?.[1];
  if (!money || !/\b(?:currenc(?:y|ies)|uses?|used|using|legal tender|money)\b/i.test(claim)) return null;
  const country = (claim.replace(money, ' ').match(/\p{Lu}[\p{L}'’-]+(?:\s+(?:(?:and|of|the)\s+)?\p{Lu}[\p{L}'’-]+)*/gu) ?? []).map((n) => n.replace(/^The\s+/, '')).find((n) => n && n !== 'The');
  return country ? { money, country } : null;
}

const UNIVERSAL = /^\s*(?:every(?: single)?|all(?: of)?(?: the)?|each|any|no)\s+(.{3,50}?)\s+(?:can(?:not|'t)?|could|will|would|must|may|is|are|was|were|has|have|had|do(?:es)?|did|lays?|lives?|contains?|needs?|requires?|comes?|causes?|makes?|gives?|produces?|uses?)\b(.*)$/i;
/** For "Every cryptocurrency payment can be reversed ...": { subject, rest }, as one exception settles it; else null. */
export function universal(claim) {
  const m = String(claim).match(UNIVERSAL);
  return m && !/^(?:one|body|thing)\b/i.test(m[1]) ? { subject: m[1].trim(), rest: m[2] } : null;
}
const PAID = /\b(?:payments?|transactions?|transfers?|purchases?|deposits?|withdrawals?)\b/i;
/** Searches that reach what disproves such a claim: its subject alone, and its subject in the opposite words. */
export function universalSearches(claim) {
  const u = universal(claim);
  if (!u) return [];
  const undone = PAID.test(u.subject) && /\b(?:revers|undone|refund|charged? ?back|cancel)/i.test(u.rest);
  return [...(undone ? [`${u.subject} irreversible`] : []), u.subject];
}

// whether a payment can be taken back is told in these words, which the claim does not use
const FINAL = /\b(?:irreversibl[ey]|irrevocabl[ey]|non-?reversible|chargebacks?|cannot be (?:reversed|undone|refunded))\b/i;
const BACK = /\b(?:revers(?:ed|ible|al)|undone|refund(?:ed|able)?|charged? ?back|clawed back)\b/i;
/** For a claim that a payment can be reversed: the sentences on whether it can. */
export const finalSentences = (claim, list, max = 2) => (PAID.test(claim) && BACK.test(claim) ? list.filter((s) => FINAL.test(s)).sort((a, b) => /irrev/i.test(b) - /irrev/i.test(a)).slice(0, max) : []);

/** An article's sentences past its clipped opening, with those the clip cut off: the one that settles a claim is often there. */
export const pastOpening = (paras, opening) => [...sentences(paras.slice(0, 2).join(' ')).filter((s) => !opening.includes(s)), ...sentences(paras.slice(2).join(' '))];

/** Up to four on-topic Wikipedia passages: each article's opening and its sentences closest to the claim. */
export async function wikipediaEvidence(claim, { query, lead = [], name = null, meaning = false } = {}) {
  const caps = (claim.match(/\b[A-Z][\p{L}\d'’-]+(?:\s+(?:of|the|de|van|von|da|and|&)?\s*[A-Z][\p{L}\d'’-]+)*/gu) ?? []).filter((n, i) => i > 0 || n.split(/\s+/).length > 1);
  // each named subject's own article first, then what a search for the whole claim finds
  const subjects = query ? [...new Set([...namesIn(claim), ...caps.filter((n) => !TASK.test(`${n} `))])].slice(0, 3) : [...new Set([...designations(claim), ...caps])].slice(0, 3);
  const named = await Promise.all(subjects.map((n) => titleFor(n).catch(() => null)));
  // a question: the search on its key words leads, as its capitalised words may name something else
  const titles = query
    ? await (async () => {
      const found = await search(query, 4);
      // full names ("Hodgkinson Goldfield") lead; a single capitalised word only when the search agrees
      const full = namesIn(claim).length;
      const both = named.filter((t, k) => t && (k < Math.min(full, 2) || found.includes(t)));
      return [...new Set([...both, ...found, ...named.filter(Boolean)])].slice(0, 4);
    })()
    : [...new Set([...named.filter(Boolean), ...(await search(claim, 3)), ...(caps.length ? [] : await search(words(claim).join(' '), 3).catch(() => []))])].slice(0, 5);
  if (lead.length) {
    const own = (await Promise.all(lead.map((t) => titleFor(t).catch(() => null)))).filter(Boolean);
    titles.splice(0, titles.length, ...[...new Set([...own, ...titles])].slice(0, 6));
  }
  const works = query ? [] : await workTitles(claim).catch(() => []);
  if (works.length) titles.splice(0, titles.length, ...[...new Set([...works, ...titles])].slice(0, 5));
  const paid = query ? null : currencyClaim(claim);
  if (paid) {
    // the money named has an article that says whose it is, and so has the money the country does use
    const own = [await titleFor(paid.money).catch(() => null), ...(await search(`currency of ${paid.country}`, 1).catch(() => []))].filter(Boolean);
    titles.splice(0, titles.length, ...[...new Set([...own, ...titles])].slice(0, 5));
  }
  const goods = query ? [] : outputTitles(claim);
  if (goods.length) {
    const thing = goods[0].split(' ')[0].toLowerCase();
    const own = (await Promise.all(goods.map((t) => titleFor(t).catch(() => null)))).filter((t) => t?.toLowerCase().includes(thing));
    titles.splice(0, titles.length, ...[...new Set([...own, ...titles])].slice(0, 4));
  }
  const pair = query || goods.length ? [] : compared(claim);
  if (pair.length) {
    // each side's own article states its own measurement
    const own = (await Promise.all(pair.map((t) => titleFor(t).catch(() => null)))).filter(Boolean);
    titles.splice(0, titles.length, ...[...new Set([...own, ...titles])].slice(0, 4));
  }
  const wide = query || works.length || paid || goods.length || pair.length || named.some(Boolean) ? [] : universalSearches(claim);
  if (wide.length) {
    const own = (await Promise.all(wide.map((s) => search(s, 2).catch(() => [])))).flat();
    titles.splice(0, titles.length, ...[...new Set([...own, ...titles])].slice(0, 6));
  }
  const main = meaning ? await titleFor(matterOf(claim)).catch(() => null) : null;
  if (main) titles.splice(0, titles.length, ...[...new Set([main, ...titles])].slice(0, 4));
  const arts = (await Promise.all(titles.map((t) => articleText(t).catch(() => null)))).filter((a) => a && !/\bmay (?:also )?refer to:/i.test(a.text.slice(0, 250)) && (query || fitsRelease(claim, a.title, a.text)));
  // a claim with figures about something named in it: the article's tables may be the only place that states them
  const said = ` ${words(claim).join(' ')} `;
  const tables = await Promise.all(arts.map((a) => (/\d/.test(claim) && said.includes(` ${words(a.title.replace(/\s*\(.*\)$/, '')).join(' ')} `)
    ? articleTables(a.title).then((t) => tableEvidence(t, claim)).catch(() => '')
    : !query && sizeClaim(claim) && pair.some((p) => words(p).join(' ') === words(a.title.replace(/\s*\(.*\)$/, '')).join(' ')) ? articleTables(a.title).then((t) => sizeRows(t)).catch(() => '') : '')));
  // a comparison ("taller than") is settled by each subject's measurement, whose sentences use other words
  const extra = DIMENSIONS.filter(([re]) => re.test(claim)).flatMap(([, ws]) => ws);
  return arts.map((a, k) => {
    const paras = a.text.split('\n').map((p) => p.trim()).filter((p) => p.length > 40);
    // the article on the very thing asked about is read further: who made it is rarely in its opening
    if (lead.length && k === 0) return { title: `Wikipedia: ${a.title}`, url: a.url, text: clip(paras.join(' '), 3000) };
    // why a thing matters is told at the end of an article's introduction, after what it is
    if (meaning && (a.title === main || (main && k === 0) || (!/\)$/.test(a.title) && said.includes(` ${words(a.title).join(' ')} `)))) {
      const intro = clip(paras.slice(0, 5).join(' '), 4200);
      const why = sentences(paras.slice(1).join(' ')).filter((s) => s.length > 60 && s.length < 450 && WEIGHT.test(s) && !intro.includes(s)).slice(0, 4);
      const uses = usesOf(sentences(paras.slice(1).join(' ')).filter((s) => s.length > 60 && s.length < 450 && !intro.includes(s) && !why.includes(s)));
      return { title: `Wikipedia: ${a.title}`, url: a.url, text: [intro, ...why, ...uses].join(' … ') };
    }
    const opening = clip(paras.slice(0, 2).join(' '), 900);
    // sentences that name the very thing asked about come first
    const naming = name ? sentences(paras.join(' ')).filter((s) => s.length < 600 && s.toLowerCase().includes(name.toLowerCase())).slice(0, 2) : [];
    const body = pastOpening(paras, opening).filter((s) => s.length > 30 && s.length < 500);
    const heat = query ? [] : [...(HEAT.test(claim) ? heatSentences(body, a.title) : []), ...finalSentences(claim, body)];
    const scored = [...heat, ...closest(body, claim, a.title, extra).filter((s) => !heat.includes(s))].slice(0, 5);
    if (query && asksWhen(claim) && words(a.title.replace(/\s*\(.*\)$/, '')).every((w) => said.includes(` ${w} `))) {
      const dated = datedSentences(body, claim, a.title);
      return { title: `Wikipedia: ${a.title}`, url: a.url, text: [opening, clip(dated.join(' … '), 1600)].filter(Boolean).join(' … ') };
    }
    return { title: `Wikipedia: ${a.title}`, url: a.url, text: [clip([...naming, opening, ...scored.filter((s) => !naming.includes(s))].join(' … '), naming.length ? 2400 : 1800), tables[k]].filter(Boolean).join('\n') };
  }).filter((e) => e.text.length > 60);
}

const SYSTEM = `You are a careful fact-checker. You judge one claim using the numbered evidence passages you are given.
Rules:
- Base the verdict on the evidence. Cite the passages you rely on as [1], [2] and so on.
- If the evidence does not address the claim but the claim concerns a widely documented, stable fact you are certain of (including the published values of a technical standard, a unit or a physical constant), you may still judge it; then set "basis" to "general knowledge" and say so.
- If neither the evidence nor certain general knowledge settles it (opinions, predictions, private or very recent events, vague text that is not a claim), answer "Unverified".
- Verdicts: True (accurate), Mostly True (accurate apart from a minor detail), Mixed (parts true, parts false), Misleading (literally true but gives a false impression), Mostly False (contains a true element but is wrong on its main point), False (wrong), Unverified.
- For a compound claim, every part must hold for True. When it joins separate facts ("X is A and B") and one of them is plainly wrong, the claim as a whole is False: say so first, give the correct fact for the wrong part, then say which part is right. Keep Mixed for a single point on which the evidence is itself divided.
- A passage settles the claim, and is cited, when it implies the answer without using the claim's words: "the world's largest producer since 2007" settles which of two countries produced more in any later year.
- When passages disagree on how many share a record, check each extra member against the claim's own threshold: someone with exactly 100 is not among those with "more than 100". A count the subject's own article states in the claim's terms stands unless a passage gives a figure that disproves it; then say that another article counts differently.
- A claim about every, all, any or no member of a group is settled by one clear exception: if a passage, or certain general knowledge, shows that the thing normally does not hold or fails in well-known cases, the verdict is False, not Unverified and not Mixed. Name the exception, and say in which cases the claim does hold when a passage tells you.
- A round figure holds when the exact one rounds to it at the precision the claim uses: 99.98 supports "100", 8,848.86 supports "8,849". Say True and give the exact figure; do not mark a claim down for ordinary rounding unless it says "exactly".
- For a claim that compares two things, give the measurement of each with its unit, each cited to the passage that states it, and say plainly which is greater and by roughly how much. When the units differ and a converted figure is given, give both in the same unit. Never write "the passage" or "according to the passage": state the fact and cite it.
- Give every figure in the units its passage states. Never convert a unit yourself: print a converted figure only when a passage or this service's list of converted lengths gives it; otherwise, when the units differ, compare them in words ("several times higher").
- When two or more passages state the settling fact, cite each of them.
- A thing said to be released that bears a person's or a band's name is the work of that name (a self-titled album) when a passage describes one: judge the claim on that work, and give its own date and label.
- Never say that something did not happen, or that there is no evidence of it, only because the passages do not mention it.
Reply with JSON only, no other text:
{"verdict": "...", "basis": "evidence" or "general knowledge", "reasoning": "two or three sentences: first state plainly whether the claim is true or false and the correct fact, then the supporting text with its citation, including the figure, date or name in the evidence that settles it when there is one", "cited": [numbers]}`;

/** Parse the model's reply; null when it is not a usable verdict. */
/** The model's own citation marks ("【1†L1-L4】") as the plain "[1]" it was asked for. */
export const plainCites = (s) => String(s).replace(/\s*【\s*(\d+)[^】]*】/g, ' [$1]').replace(/\s*【[^】]*】/g, '');
/** A last sentence left without its full stop, before or after its citations. */
export const ended = (s) => (/[.!?]["”')]*\s*(?:\[[^\]]*\]\s*)*$/.test(s) ? s : `${s.trimEnd()}.`);

export function parseReply(text) {
  const body = plainCites(text).replace(/<think>[\s\S]*?<\/think>/g, '').replace(/```(?:json)?/g, '');
  const m = body.match(/\{[\s\S]*\}/);
  if (!m) return null;
  let j;
  try { j = JSON.parse(m[0]); } catch { return null; }
  const verdict = VERDICTS.find((v) => v.toLowerCase() === String(j.verdict ?? '').trim().toLowerCase());
  const reasoning = String(j.reasoning ?? '').trim();
  if (!verdict || reasoning.length < 10) return null;
  const cited = (Array.isArray(j.cited) ? j.cited : []).map(Number).filter(Number.isInteger);
  return { verdict, reasoning, cited, general: /general/i.test(String(j.basis ?? '')) };
}

const REWRITE = `You rewrite a fact-check result in plain English. The verdict is fixed: do not change it or argue with it.
Write two or three sentences. The first states plainly whether the claim is true or false and gives the correct fact (for example "The claim is false: Madrid, not Barcelona, is the capital of Spain."). The next names the source and quotes or paraphrases what it says, using only the record you are given. Add no facts that are not in the record.
Reply with JSON only: {"reasoning": "..."}`;

const SAYS_TRUE = /\b(?:is|are|was|were) (?:true|accurate|correct)\b|\bthe claim holds\b/i;
const SAYS_FALSE = /\b(?:false|incorrect|inaccurate|wrong|not true|not accurate|not correct)\b/i;

/** Does the first sentence of `text` agree with `verdict`'s side? (Mixed / Misleading: anything goes.) */
export function agreesWith(verdict, text) {
  const first = String(text).split(/(?<=[.!?])\s/)[0];
  if (/^(True|Mostly True)$/.test(verdict)) return !SAYS_FALSE.test(first);
  if (/^(False|Mostly False)$/.test(verdict)) return SAYS_FALSE.test(first) || !SAYS_TRUE.test(first);
  return true;
}

/**
 * Plain-English reasoning for a verdict the rule-based checks reached, written by the model from that
 * check's own record. The verdict is kept; a rewrite that reads as the opposite verdict is dropped.
 * Returns the new reasoning, or null (the caller keeps its own).
 */
export async function llmRewrite(claim, result) {
  return cached(`llmrw|${claim}|${result.verdict}`, 6 * 3600_000, async () => {
    const user = `Claim: ${claim}\nVerdict: ${result.verdict}\nRecord from the check: ${clip(result.reasoning, 1400)}`;
    const text = plainCites(await chat([{ role: 'system', content: REWRITE }, { role: 'user', content: user }], { maxTokens: 1500 }))
      .replace(/<think>[\s\S]*?<\/think>/g, '').replace(/```(?:json)?/g, '');
    const m = text.match(/\{[\s\S]*\}/);
    let reasoning;
    try { reasoning = String(JSON.parse(m?.[0] ?? '').reasoning ?? '').trim(); } catch { throw new Error('unreadable rewrite'); }
    if (reasoning.length < 20 || reasoning.length > 900 || !agreesWith(result.verdict, reasoning)) throw new Error('unusable rewrite');
    return reasoning;
  });
}

/** For a release claim: the reasoning without a closing "No evidence shows a 2011 release", which passages on one work cannot support. */
export function withoutAbsence(claim, reasoning) {
  if (!releaseClaim(claim)) return reasoning;
  const all = String(reasoning).split(/(?<=[.!?\]])\s+(?=[A-Z])/);
  const kept = all.filter((x, i) => i === 0 || !/^(?:There (?:is|was) |The (?:evidence|passages?) (?:shows?|gives?|contains?) )?no (?:evidence|record|source|passage|indication|mention)\b/i.test(x));
  return kept.join(' ');
}

/** For a claim on which country produces more: the passages' sentences that rank producers, set out for the model. */
export function rankings(claim, ev) {
  const thing = outputTitles(claim)[0]?.split(' ')[0].toLowerCase();
  if (!thing) return '';
  const said = ev.flatMap((e, k) => sentences(e.text).filter((s) => s.length < 500 && s.toLowerCase().includes(thing) && /\b(?:largest|biggest|leading|top|overtook|surpassed|ranked)\b/i.test(s) && /\b(?:producer|production|output|produced)\b/i.test(s)).slice(0, 2).map((s) => `[${k + 1}] ${s.trim()}`)).slice(0, 5);
  return said.length ? `\n\nWhat the passages say about who produces most (judge by these; a country that has been the largest since some year produced more than every other country in each later year, unless a passage says it lost the place):\n${said.join('\n')}` : '';
}

const AGAIN = `You judged this from memory. Memory of figures and rankings is often wrong, so read the passages once more, sentence by sentence. If any sentence states or implies whether the claim holds (a ranking such as "the largest since 2007" covers every later year, a total, a date, a name), judge by that sentence, even against your first answer, cite its passage and set "basis" to "evidence". Only if no sentence bears on it, judge again on its own merits with "basis" "general knowledge". Reply with the same JSON only.`;
const side = (v) => (/True$/.test(v) ? 1 : /False$/.test(v) ? -1 : 0);
/** Of a verdict from memory and a second look at the passages: the one to give, or null when they disagree and neither rests on the evidence. */
export function settle(first, second) {
  if (!second) return first;
  if (!second.general && second.cited.length && second.verdict !== 'Unverified') return second;
  return second.verdict !== 'Unverified' && side(second.verdict) !== side(first.verdict) ? null : first;
}

/**
 * The model's verdict on `claim`, or null (no evidence, no usable reply, the model failing): the
 * caller then keeps its own answer. `prior` is the rule-based Unverified answer, passed on as context.
 */
/** A reply that cannot be read is asked for once more; a second one is thrown, as a stored "nothing" would answer the claim for hours. */
export async function readable(ask) {
  const text = await ask([]);
  const reply = parseReply(text);
  if (reply) return { text, reply };
  console.error(`verdict reply unreadable, asked again: ${clip(String(text).replace(/\s+/g, ' '), 160)}`);
  const again = await ask([{ role: 'user', content: 'Reply again with the JSON object only, in the form asked for.' }]);
  const second = parseReply(again);
  if (!second) throw new Error('unreadable verdict twice');
  return { text: again, reply: second };
}

const COUNTED = /\bone of (?:(?:only|just|the|exactly|a mere)\s+)*(two|three|four|five|six|seven|eight|nine|ten|\d{1,3})\b/i;
/**
 * "One of four bowlers ...": which passages give that count in a sentence on the same thing, and which another.
 * When most agree with the claim, one article that counts differently does not make the claim false.
 */
export function countNote(claim, ev) {
  const n = String(claim).match(COUNTED)?.[1]?.toLowerCase();
  if (!n) return '';
  const same = [], other = [];
  ev.forEach((e, i) => {
    const said = sentences(e.text.replace(/ … /g, ' ')).filter((s) => COUNTED.test(s) && shared(claim, s) >= 0.5).map((s) => s.match(COUNTED)[1].toLowerCase());
    if (said.includes(n)) same.push(i + 1); else if (said.length) other.push({ k: i + 1, m: said[0] });
  });
  if (same.length < 2 || same.length <= other.length) return '';
  // the subject's own article among those that agree decides it
  const own = same.some((k) => ` ${words(claim).join(' ')} `.replace(/^ (?:the|an?) /, ' ').startsWith(` ${words(ev[k - 1].title.replace(/^Wikipedia: (?:The )?|\s*\(.*\)$/g, '')).join(' ')} `));
  return `\n\nCount check by this service: passages ${same.map((k) => `[${k}]`).join(' and ')} give the count as ${n}, as the claim does${other.length ? `; ${other.map((o) => `[${o.k}] says ${o.m}`).join(', ')}. The count is settled by the passages that agree: ${own ? 'the verdict on the count is True, not Mixed or Mostly False' : 'do not call the claim false over the odd one out'}, and a last sentence says that the other article counts differently` : ''}.`;
}

export async function llmVerdict(claim, prior) {
  return cached(`llm|${claim}`, 6 * 3600_000, async () => {
    const [figures, tax, wiki, myths] = await Promise.all([whoFigures(claim).catch(() => []), irsEvidence(claim).catch((err) => { console.error('IRS page not read:', err.message); return []; }), wikipediaEvidence(claim).catch(() => []), misconceptions().then((l) => nearMyths(claim, l)).catch(() => [])]);
    // an article that shares hardly a word with the claim was found by chance
    const ev = [...tax, ...figures, ...myths, ...wiki.filter((e) => shared(claim, `${e.title} ${e.text}`) >= 0.34 || ownArticle(claim, e.title)).slice(0, 4)];
    // what the register / review checks found is evidence too ("no EMA record for X" is a finding)
    if (prior?.reasoning && !/could not be read/i.test(prior.reasoning)) {
      ev.push({ title: 'Checks of official registers and PubMed by this service', url: prior.sources?.[0], text: clip(prior.reasoning, 900) });
    }
    const user = `Claim: ${claim}\n\nEvidence:\n${ev.length ? ev.map((e, i) => `[${i + 1}] ${e.title}\n${e.text}`).join('\n\n') : '(none found)'}${rankings(claim, ev)}${countNote(claim, ev)}${unitNote(claim, ev)}`;
    const messages = [{ role: 'system', content: SYSTEM }, { role: 'user', content: user }];
    const { text, reply: first } = await readable((more) => chat([...messages, ...more]));
    let reply = first;
    // a verdict from memory can come out either way on another day: the passages are read once more
    if (reply?.general && reply.verdict !== 'Unverified' && ev.length) {
      const second = await chat([...messages, { role: 'assistant', content: text }, { role: 'user', content: AGAIN }], { timeoutMs: 12000 }).then(parseReply).catch(() => null);
      reply = settle(reply, second);
    }
    if (reply.verdict === 'Unverified') return { ...reply, sources: ev.map((e) => e.url).filter(Boolean).slice(0, 3) };
    const used = reply.cited.map((n) => ev[n - 1]).filter(Boolean);
    const sources = [...new Set((used.length ? used : ev).map((e) => e.url).filter(Boolean))].slice(0, 4);
    const note = reply.general || !used.length
      ? ` The passages retrieved do not state this directly; the verdict rests on the model's general knowledge (${llmModel()}).`
      : ` Verdict written by a language model (${llmModel()}) from the cited text, which this service fetched itself.`;
    // citations refer to the numbered passages; name them so the reasoning reads on its own
    const named = splitCites(withoutAbsence(claim, reply.reasoning)).replace(/\[(\d+)\]/g, (s, n) => (ev[n - 1] ? `[${ev[n - 1].title}]` : ''));
    return { verdict: reply.verdict, reasoning: `${ended(named)}${note}`, sources };
  });
}
