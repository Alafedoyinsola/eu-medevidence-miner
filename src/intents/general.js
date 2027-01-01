// General claims, judged on English Wikipedia:
//  1. a popular myth: the claim matches an entry of Wikipedia's lists of common misconceptions,
//     each of which opens with the correct statement ("Sugar does not cause hyperactivity ...");
//  2. otherwise the article the claim is about: a sentence that states every part of the claim
//     supports it; a sentence that states the same relation with a different name, place or
//     number contradicts it.
// Anything weaker is answered Unverified. Every verdict quotes the sentence it rests on.
import { clip } from '../http.js';
import { parseCompanyClaim } from './companycheck.js';
import { articleText, fitsRelease, misconceptions, search, titleFor, workTitles } from '../sources/wikipedia.js';

const LEGAL_FORM = /^(?:inc(?:orporated)?|corp(?:oration)?|ltd|limited company|company|llc|limited liability company|plc|public limited company)\.?$/i;
const STOP = new Set(('a an the and or but of in on at to for from by with as into onto over under about than then that this these those it its is are was were be been being am do does did has have had having will would shall should can could may might must not no never nor ' +
  'there here which who whom whose what when where why how all any some most more less very only just also even still such so if while because though although true false claim fact really actually ' +
  'one ones thing things people person someone everyone something everything i we you he she they them his her their our your').split(' '));
const NEG = /\b(?:not|never|no|cannot|can't|doesn't|don't|didn't|isn't|aren't|wasn't|weren't|won't|neither|nor|myth|misconception|false|incorrect|untrue|contrary)\b/i;
// relations a lead sentence states without the claim's verb ("X is a tower ... in Paris")
const WEAK_ANCHORS = new Set('located situated found based lies lie sits sit stands stand placed took take place happened occurred fought held'.split(' '));
// words that change what a claim asserts; a supporting sentence must carry them too
const QUALIFIERS = /\b(?:mainly|mostly|primarily|chiefly|largely|only|always|never|all|every|entire|first|last|largest|smallest|highest|lowest|longest|shortest|oldest|youngest|biggest|tallest|fastest|most|least|sole|solely|exclusively)\b/gi;

const fold = (s) => String(s).normalize('NFKD').replace(/[̀-ͯ]/g, '');
const unit = (s) => s.replace(/\s*°\s*C\b/g, ' degrees celsius').replace(/\s*°\s*F\b/g, ' degrees fahrenheit').replace(/%/g, ' percent');
const words = (s) => fold(unit(s)).toLowerCase().replace(/['’]s\b/g, '').replace(/[^a-z0-9.\s-]/g, ' ').replace(/(?<!\d)\.|\.(?!\d)/g, ' ').split(/[\s-]+/).filter(Boolean);
// irregular forms to a shared prefix ("fell" and "fall", "wrote" and "written")
const LEMMA = { fell: 'fall', fallen: 'fall', wrote: 'writ', write: 'writ', written: 'writ', writes: 'writ', writing: 'writ', built: 'build', began: 'begin', begun: 'begin', won: 'win', ran: 'run', made: 'make', took: 'take', taken: 'take', gave: 'give', given: 'give', sank: 'sink', sunk: 'sink', flew: 'fly', drew: 'draw', drawn: 'draw', sang: 'sing', sung: 'sing', led: 'lead', held: 'hold', invented: 'invent', discovered: 'discover', died: 'die', dies: 'die', born: 'born', painted: 'paint', composed: 'compos', founded: 'found' };
export const stem2 = (w) => LEMMA[w] ?? (w.length > 4 ? w.replace(/(?:ing|ed|es|s)$/, '') : w);
const isNum = (w) => /^\d+(?:\.\d+)?$/.test(w);
// a sentence that reports the claim as doubtful does not support it
const DOUBT = /\b(?:myth|misconception|factoid|questionable|dubious|disputed|debunked|apocryphal|urban legend|popular(?:ly)? (?:belief|believed|culture)|erroneous(?:ly)?|mistaken(?:ly)?|false(?:ly)?|contrary to|claims? that|allegedly|rumou?r)\b/i;

/** Content terms of a text: stems of the words that carry meaning, and its numbers. */
export function terms(s) {
  const ws = words(s).filter((w) => !STOP.has(w) && (w.length > 2 || isNum(w)));
  return [...new Set(ws.map((w) => (isNum(w) ? w : stem2(w))))];
}

/** Claim terms in order, as they occur: for checking that a sentence keeps them together. */
const seq = (s) => words(s).filter((w) => !STOP.has(w) && (w.length > 2 || isNum(w))).map((w) => (isNum(w) ? w : stem2(w)));

/** Do terms the claim puts next to each other ("capital ... Australia") sit close in the sentence too? */
function together(claimSeq, rest, keys, sentence, passive) {
  const sSeq = seq(sentence);
  const pos = (t) => sSeq.findIndex((x) => x === t || (x.startsWith(t) && x.length - t.length <= 3));
  const inRest = claimSeq.filter((t) => rest.includes(t));
  for (let k = 0; k + 1 < inRest.length; k++) {
    const a = pos(inRest[k]);
    const b = pos(inRest[k + 1]);
    if (a < 0 || b < 0) continue;
    if (Math.abs(b - a) > 5) return false;
    // a name or number and its relation keep the claim's order: "capital ... of Canada", not
    // "Canada ... capital of Ontario"; "Sydney is the capital", not "the capital ..., and Sydney".
    // Only a passive sentence ("written by Shakespeare") reverses a doer and its verb.
    const isName = (t) => keys.includes(t) && !isNum(t); // dates move freely ("On 20 July 1969, ... landed")
    const mixed = isName(inRest[k]) !== isName(inRest[k + 1]) && !isNum(inRest[k]) && !isNum(inRest[k + 1]);
    if (mixed && b < a && !(passive && isName(inRest[k]))) return false;
  }
  return true;
}

/** Capitalised names in the claim that are not its first word: "Berlin", "Einstein". */
export function names(claim) {
  const toks = fold(claim).replace(/['’]s\b/g, '').replace(/[^A-Za-z0-9\s-]/g, ' ').split(/\s+/).filter(Boolean);
  return [...new Set(toks.filter((t, i) => i > 0 && /^[A-Z][a-z]/.test(t)).map((t) => stem2(t.toLowerCase())))];
}

/** Runs of capitalised words, as written: "Satoshi Nakamoto", "Hamlet". */
export function properNames(claim) {
  const runs = fold(claim).match(/\b[A-Z][a-zA-Z'-]+(?:\s+(?:of\s+|the\s+)?[A-Z][a-zA-Z'-]+)*/g) ?? [];
  return runs.filter((r) => !/^(?:The|A|An|In|On|At|It|This|That|There)$/.test(r)).map((r) => r.replace(/^The\s+/, ''));
}

const hasTerm = (set, t) => set.has(t) || [...set].some((x) => x.startsWith(t) && x.length - t.length <= 3);
const sentencesOf = (text) => text.split(/\n+/).flatMap((p) => p.split(/(?<=[a-z0-9)\]"'][.!?])\s+(?=[A-Z"'(])/)).map((s) => s.trim()).filter((s) => s.length > 20 && s.length < 600);

export function parseGeneral(claim) {
  const negated = /\b(?:not|never|no|cannot|can't|doesn't|don't|didn't|isn't|aren't|wasn't|weren't|won't)\b/i.test(claim);
  return { claim, negated, terms: terms(claim), seq: seq(claim), nums: words(claim).filter(isNum), names: names(claim) };
}

/** The misconception entry a claim states (or denies), if any. */
export function matchMyth(c, entries) {
  if (c.terms.length < 3) return null;
  let best = null;
  for (const e of entries) {
    // the entry's opening sentences carry the corrected statement; its first sentence must name the topic
    const ss = sentencesOf(e.text);
    const head = ss.slice(0, 3).join(' ');
    const set = new Set(terms(head));
    const firstSet = new Set(terms(ss[0] ?? ''));
    const hit = c.terms.filter((t) => hasTerm(set, t)).length / c.terms.length;
    const firstHit = c.terms.filter((t) => hasTerm(firstSet, t)).length / c.terms.length;
    // an entry correcting a specific number or date the claim does not give ("not on 4 July 1776")
    // is about another claim
    const firstNums = words(ss[0] ?? '').filter(isNum);
    const numsOk = c.nums.every((n) => set.has(n)) && firstNums.every((n) => c.nums.includes(n));
    if (numsOk && hit >= 0.7 && firstHit >= 0.5 && (!best || hit > best.hit)) best = { ...e, head: ss.slice(0, 2).join(' '), hit };
  }
  return best;
}

const MONTHS = /^(?:january|february|march|april|may|june|july|august|september|october|november|december|monday|tuesday|wednesday|thursday|friday|saturday|sunday)$/;
// "the English playwright": a nationality describes, it is not a rival value
const DEMONYM = /^(?:english|french|german|british|american|italian|spanish|russian|chinese|japanese|irish|scottish|welsh|dutch|greek|roman|european|african|asian|indian|canadian|australian|swis|swiss|swedish|norwegian|danish|polish|austrian|portuguese|mexican|brazilian|korean|arab|jewish|christian|catholic|muslim|islamic|soviet|persian|egyptian|turkish|hungarian|czech|belgian|israeli|iranian|iraqi|syrian|nigerian|kenyan|ethiopian|argentin|chilean|cuban|filipino|thai|vietnamese|pakistani|scandinavian|latin|western|eastern|northern|southern|central)/;
const WEAK = new Set([...WEAK_ANCHORS].map(stem2));
const better = (a, b) => (a.lead !== b.lead ? a.lead : a.cov > b.cov);

/**
 * One article's evidence on a claim: the best sentence stating it (`support`) and the best stating
 * the same relation with another value next to it (`contra`), each marked when it is in the lead.
 */
export function judgeArticle(c, title, text) {
  const titleSet = new Set(terms(title));
  const rest = c.terms.filter((t) => !hasTerm(titleSet, t) && !WEAK.has(t));
  if (!rest.length) return null;
  // the claim's first word is capitalised anyway; it is a name if the article capitalises it mid-sentence
  const first = fold(c.claim).match(/^\s*([A-Z][a-zA-Z-]+)/)?.[1];
  const firstIsName = first && !/^(?:The|A|An)$/.test(first)
    && (/^\s*[A-Z][a-zA-Z-]+\s+[A-Z]/.test(fold(c.claim)) || new RegExp(`[a-z,;]\\s+${first}\\b`).test(fold(text)));
  const keys = rest.filter((t) => isNum(t) || c.names.includes(t) || (firstIsName && t === stem2(first.toLowerCase())));
  const anchors = rest.filter((t) => !keys.includes(t));
  const quals = [...new Set((c.claim.match(QUALIFIERS) ?? []).map((q) => q.toLowerCase()))].filter((q) => q !== 'never' || !c.negated);
  const firstPara = text.split(/\n+/).find((p) => p.trim().length > 40) ?? '';
  const leadCount = sentencesOf(firstPara).length;
  const out = { support: null, contra: null };
  sentencesOf(text).forEach((s, i) => {
    const lead = i < leadCount;
    const sSeq = seq(s);
    const set = new Set(sSeq);
    // names and numbers match exactly ("Brazil" is not "Brazilian"); other words by prefix
    const at = (t) => sSeq.findIndex((x) => x === t || (!keys.includes(t) && x.startsWith(t) && x.length - t.length <= 3));
    const cov = rest.filter((t) => (keys.includes(t) ? set.has(t) : hasTerm(set, t))).length / rest.length;
    const keyHit = keys.filter((t) => set.has(t)).length;
    const doubt = NEG.test(s) || DOUBT.test(s);
    const qualOk = quals.every((q) => new RegExp(`\\b${q}\\b`, 'i').test(s));
    // a short claim must be stated whole: three of "largest planet Solar System" is "largest crater in the Solar System"
    const need = rest.length <= 4 ? 1 : 0.75;
    const viaBy = (txt) => anchors.some((a) => new RegExp(`\\b${a}\\w*\\s+by\\b`, 'i').test(txt));
    const passive = viaBy(s) && !viaBy(c.claim);
    if (cov >= need && keyHit === keys.length && qualOk && !doubt && together(c.seq, rest, keys, s, passive)) {
      const cand = { s, cov, lead };
      if (!out.support || better(cand, out.support)) out.support = cand;
    }
    // same relation, another value beside it: "Canberra is the capital" against "Sydney is the capital"
    if (!keys.length || doubt) return;
    const anchorPos = anchors.map(at).filter((p) => p >= 0);
    // with no relation word ("X is located in Y"), only the defining first sentence of the article
    // about the claim's subject counts, not of the article about Y
    if (anchors.length ? anchorPos.length < anchors.length : i !== 0 || !hasTerm(titleSet, c.seq[0])) return;
    const dist = (p) => (anchors.length ? Math.min(...anchorPos.map((a) => Math.abs(a - p))) : 0);
    const keyDist = Math.min(...keys.map(at).filter((p) => p >= 0).map(dist), Infinity);
    if (keyDist <= 8) return;
    // The other value must sit closer to the relation than any mention of the claim's own value, and
    // on the same side of it as in the claim ("Sydney is the capital": before it). "written by X"
    // puts the doer after the verb, where an active claim has it before.
    const keySide = c.seq.findIndex((t) => keys.includes(t)) > c.seq.findIndex((t) => anchors.includes(t)) ? 'after' : 'before';
    const sideOk = (p) => {
      if (!anchors.length) return true;
      const a0 = anchorPos.reduce((m, a) => (Math.abs(a - p) < Math.abs(m - p) ? a : m), anchorPos[0]);
      const side = p > a0 ? (passive ? 'before' : 'after') : 'before';
      return side === keySide;
    };
    const reach = isNum(keys[0]) ? 8 : 5; // a date closes its clause: "sank in the North Atlantic on 15 April 1912"
    const ok = (p) => p >= 0 && dist(p) <= reach && dist(p) < keyDist && sideOk(p);
    // a year is contradicted only by another year, a measure by another measure
    const isYear = (w) => /^(?:1[0-9]{3}|20[0-9]{2})$/.test(w);
    // ... and in the same clause as the relation: not "introduced the transformer, based on the
    // attention mechanism proposed in 2014"
    const clauses = s.split(/[,;:()–—]/);
    const sameClause = (w) => clauses.some((cl) => {
      const cs = seq(cl); // normalised like the claim's terms ("sank" -> "sink")
      return cs.includes(w) && anchors.some((a) => cs.some((x) => x === a || (x.startsWith(a) && x.length - a.length <= 3)));
    });
    const other = isNum(keys[0])
      ? sSeq.filter((w, p) => isNum(w) && !c.nums.includes(w) && isYear(w) === isYear(keys[0]) && ok(p) && (!anchors.length || sameClause(w)))
      : names(s).filter((n) => !titleSet.has(n) && !c.terms.includes(n) && !MONTHS.test(n) && !DEMONYM.test(n) && ok(at(n)));
    if (other.length && (!out.contra || (lead && !out.contra.lead))) out.contra = { s, lead, other };
  });
  return out.support || out.contra ? out : null;
}

const flip = { True: 'False', 'Mostly True': 'Mostly False', False: 'True', 'Mostly False': 'Mostly True', Mixed: 'Mixed' };

/**
 * A general claim judged on Wikipedia. If Wikipedia cannot be read the answer is Unverified, saying
 * so: no verdict is drawn from a missing source.
 */
export async function generalCheck(claim, unverified) {
  try {
    return await judgeGeneral(claim, unverified);
  } catch (err) {
    if (!err?.source && !err?.upstream) throw err;
    return unverified(`Wikipedia could not be read just now (${err.message}), so the claim is not judged. This is not a finding about the claim.`, ['https://en.wikipedia.org/']);
  }
}

async function judgeGeneral(claim, unverified) {
  const c = parseGeneral(claim);
  if (c.terms.length < 2) return unverified('The claim is too short to match against a source.');

  const myth = matchMyth(c, await misconceptions());
  if (myth) {
    // Every entry corrects a popular belief. An entry that corrects by negation ("Sugar does not
    // cause ...") is agreed with by a claim that also denies; an entry that corrects without one
    // ("Lightning can strike twice", "much longer than a few seconds") is the opposite of the popular
    // belief, which a claim on its topic states, negated ("never strikes twice") or not.
    const entryNeg = NEG.test(sentencesOf(myth.text)[0] ?? '');
    const verdict = entryNeg && c.negated ? 'True' : 'False';
    const reasoning = `This is listed in Wikipedia's "${myth.page}". The entry reads: "${clip(myth.head, 320)}" The claim ${verdict === 'False' ? 'states the misconception' : 'agrees with the correction'}.`;
    return { claim, verdict, brief: clip(`${verdict}: Wikipedia, common misconceptions`, 80), answer: `${verdict}. ${reasoning}`, reasoning, sources: [myth.url] };
  }

  // the claim as a whole, then each name in it ("Hamlet" for "Shakespeare wrote Hamlet")
  const named = await Promise.all(properNames(claim).slice(0, 2).map((n) => titleFor(n).catch(() => null)));
  const works = await workTitles(claim).catch(() => []);
  const titles = [...new Set([...works, ...named.filter(Boolean), ...(await search(claim, 4))])];
  // the article the claim is about: its title words are in the claim
  const claimSet = new Set(c.terms);
  // "Mercury (planet)", "São Gonçalo, Rio de Janeiro": the subject is before the bracket or comma
  const about = titles.filter((t) => !LEGAL_FORM.test(t)).filter((t) => {
    const tt = terms(t.replace(/\s*\(.*\)\s*$/, '').split(',')[0]);
    // a number in the title must be the claim's: "GPT-2" is not about GPT-3
    const ownNums = (t.match(/\d+/g) ?? []).every((n) => new RegExp(`(?<!\\d)${n}(?!\\d)`).test(claim));
    return ownNums && tt.length && tt.filter((x) => hasTerm(claimSet, x)).length / tt.length >= 0.67;
  }).slice(0, 3);
  const articles = await Promise.all(about.map((t) => articleText(t)));
  const found = articles.filter((a) => a && fitsRelease(claim, a.title, a.text)).map((a) => ({ a, j: judgeArticle(c, a.title, a.text) })).filter((f) => f.j);
  // An article's lead outweighs a sentence deep in any article; strong evidence both ways is Mixed,
  // weak evidence both ways is not judged.
  const sup = found.filter((f) => f.j.support).sort((x, y) => (better(x.j.support, y.j.support) ? -1 : 1));
  const con = found.filter((f) => f.j.contra).sort((x, y) => Number(y.j.contra.lead) - Number(x.j.contra.lead));
  const leadSup = sup.find((f) => f.j.support.lead);
  const leadCon = con.find((f) => f.j.contra.lead);
  let verdict = null;
  let used = [];
  // a lead sentence stating every part of the claim outweighs a contradiction, which is inferred
  // from another value standing where the claim's value is missing
  if (leadSup && leadSup.j.support.cov === 1) { verdict = 'True'; used = [['support', leadSup]]; }
  else if (leadSup && leadCon) { verdict = 'Mixed'; used = [['support', leadSup], ['contra', leadCon]]; }
  else if (leadSup) { verdict = leadSup.j.support.cov === 1 ? 'True' : 'Mostly True'; used = [['support', leadSup]]; }
  else if (leadCon) { verdict = 'False'; used = [['contra', leadCon]]; }
  else if (sup.length && !con.length) { verdict = 'Mostly True'; used = [['support', sup[0]]]; }
  // a contradiction deep in an article (not its lead) is too weak to judge on
  if (verdict) {
    if (c.negated) verdict = flip[verdict];
    const say = ([kind, f]) => kind === 'support'
      ? `"${f.a.title}" ${f.j.support.cov === 1 ? 'states' : 'mostly states'} it${f.j.support.lead ? ' in its lead' : ''}: "${clip(f.j.support.s, 260)}"`
      : `"${f.a.title}" gives ${f.j.contra.other.slice(0, 3).join(', ')} where the claim has ${[...c.nums, ...c.names].join(', ')}${f.j.contra.lead ? ' (lead)' : ''}: "${clip(f.j.contra.s, 260)}"`;
    const reasoning = `Wikipedia: ${used.map(say).join('; ')}.${c.negated ? ' The claim denies this.' : ''} Checked against English Wikipedia text as of today; Wikipedia is a tertiary source.`;
    return { claim, verdict, brief: clip(`${verdict}: Wikipedia, ${used[0][1].a.title}`, 80), answer: `${verdict}. ${reasoning}`, reasoning, sources: [...new Set(used.map(([, f]) => f.a.url))] };
  }
  const firm = about.length ? null : parseCompanyClaim(claim);
  if (firm) return unverified(`The claim is about a figure in the accounts of ${firm.company}, and English Wikipedia has no article on it. Only the company's annual report settles it, which was not read here, so it is not judged. This is not a finding about the claim.`, ['https://en.wikipedia.org/']);
  return unverified(`No Wikipedia article${about.length ? ` (looked at ${about.map((t) => `"${t}"`).join(', ')})` : ''} has a sentence that clearly states or contradicts the claim, so it is not judged.`, about.length ? about.map((t) => `https://en.wikipedia.org/wiki/${encodeURIComponent(t.replace(/ /g, '_'))}`) : ['https://en.wikipedia.org/']);
}
