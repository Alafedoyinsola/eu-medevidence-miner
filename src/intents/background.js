// A research question outside clinical trials (history, places, technology): answered from English
// Wikipedia and, for technical or research topics, arXiv abstracts. The service fetches the passages itself; the model only writes a short answer that cites
// them, and an answer that cites nothing it was given is replaced by the quoted passages.
import { ownUnits } from '../units.js';
import { clip } from '../http.js';
import { chat, llmEnabled, llmModel } from '../sources/llm.js';
import { arxivPapers } from '../sources/arxiv.js';
import { openAlexPapers } from '../sources/openalex.js';
import { crossrefPapers, crossrefStandards } from '../sources/crossref.js';
import { CRYPTO, eprintPapers } from '../sources/eprint.js';
import { broadHealthSubject, topicOf } from './literature.js';
import { articleText, search } from '../sources/wikipedia.js';
import { whoFigures } from '../sources/who.js';
import { asksWhen, splitCites, wikipediaEvidence } from './llmverdict.js';

const SYSTEM = `You answer a research question using only the numbered passages given.
Write 2 to 4 plain sentences (5 to 7 when a synthesis, review or comparison is asked for) that answer it directly, with the specific names, dates and numbers the passages state, citing each fact as [1], [2] and so on.
If two events fall in the same year, compare their exact dates before saying who was in office; never infer it from the year alone, and prefer a passage that says outright who did it or under which government. When asked when someone held an office, give the start and the end of each term.
When a question describes someone by what they did, name the person first. If its premise is not exact, say so and still give the answer it is most likely after.
If the passages do not answer the question, say exactly what they do and do not establish. No outside facts. Give a figure's unit only when the passage states it for that figure; when it does not, give the figure and say the abstract states no unit. A ratio whose confidence interval includes 1, or a difference whose interval includes 0, is not statistically significant: say so, and never call it a higher or lower risk. Never state that one measure both changes and does not change: when sources differ on it, say that they differ.
Reply as JSON: {"answer": "..."}`;

// "Evaluate the ... requirements" asks for a judgement, not only for what the thing is
const EVALUATE = /^\s*(?:please\s+)?(?:(?:can|could)\s+you\s+)?(?:critically\s+)?(?:evaluate|assess|appraise|critique|analy[sz]e|examine)\b|\b(?:strengths|weaknesses|limitations|advantages|disadvantages|pros and cons|effectiveness)\b/i;
export const wantsAssessment = (q) => EVALUATE.test(q);
const ASSESS = `
This question asks for an evaluation. Write 5 to 8 sentences: first what each named item is or requires, with its numbers and how it is worked out; then its purpose; then what the passages report about its effects, benefits, costs and limits, naming the setting of each study (country, years, sample). If the passages disagree, say so. End with a one-sentence overall judgement that follows from the cited passages. Leave out passages that are not about the question. Write about the subject, never about "the passages" or what they note; if no study findings are given, say so in one short sentence.`;

// "Provide a comprehensive research synthesis on X" asks for the state of a field
const SYNTHESIS = /^\s*(?:please\s+)?(?:investigate|explore|survey)\b|\b(?:synthesi[sz]e?|synthesis|(?:literature|research|systematic|comprehensive|critical)\s+(?:review|overview|survey|summary|analysis)|state[- ]of[- ]the[- ]art)\b/i;
export const wantsSynthesis = (q) => SYNTHESIS.test(q);
const SYNTH = `
This question asks for a research synthesis. Write 7 to 10 sentences: open with the overall picture; then the main named items of the kind the question asks for (standards by their number and issuing body, methods, systems, theories) and what each one covers, before anything narrower; then how the passages group or compare them; then where they disagree or what is still unsolved; end with one sentence on what this evidence can and cannot show. Combine passages rather than going through them one by one, and give a paper on a single narrow application at most a clause. Say so when a passage is a preprint or a proposal and not an adopted standard or established result. If no passage covers the exact combination asked about, explain what is established on each of its parts, with the names of the systems, proofs and results, and say in one closing sentence what is not shown. Write about the subject, never about "the passages". Call a work by the name of its system or its title, with its year ("Nova (2022)"), never by where it was found ("the arXiv 2023 paper", "the OpenAlex work"). Leave out a passage that only shares a word with the question, and never say a work is about the subject asked when its passage does not mention that subject.`;

// "What is the significance of the Magna Carta?" asks what it changed, not only what it is
const MEANING = /\b(?:significan(?:ce|t)|importan(?:ce|t)|legacy|historical(?:ly)? (?:impact|influence|significant)|(?:lasting|long-term) (?:impact|influence|effects?))\b/i;
export const wantsMeaning = (q) => MEANING.test(q) && !/\b(?:statistical|clinical)(?:ly)?\s+significan/i.test(q) && !wantsAssessment(q) && !wantsSynthesis(q);
const WHY = `
This question asks why something matters. Write 5 to 7 sentences instead: open with the main reason it matters, in one sentence, naming the principle it set down or the change it brought; then what it is, with its date, the people who made it and why; then its direct results; then its later influence, naming each country, document, law, movement or field the passages name; for a theory, discovery or invention, also the observation or test that confirmed it and the practical uses that rest on it, when the passages give them; then how it is regarded today or what it leaves open. Say that historians or researchers correct a popular view only when a passage says exactly that; otherwise do not mention historians or a popular view. Never credit it with something the passages do not say.`;

const DATE = `
This question asks for a date. Write 2 to 4 sentences, never one alone. Open with the date itself, as exact as the passages give it, and what happened then. If the thing first appeared under another name, was renamed later, or grew out of an earlier model or version, give those dates too, each with what it is the date of, so that no reading of the question is left out. If the passages give different dates, say so.`;

const FIGURES = `
This question asks for official figures, and a passage gives the World Health Organization's own. Write 3 to 6 sentences: open with the latest figure for the main thing asked about, with its year, unit and uncertainty range; then the other figures that answer the question; then how they changed over the years given, with the values at both ends; then, in a sentence, what the other passages add to explain them, if anything. Call an estimate an estimate, and keep each figure with its own year. When places are compared, say which is higher for each measure. Leave out a passage that adds nothing, without mentioning it. When a count is asked for and only a rate is given, open with the rate and say it is a rate.`;

const BROAD = `
This question asks about overall health effects. Write 5 to 7 sentences: open with one sentence naming the two to four effects with the best support; then give each one with the figures and the kind of evidence behind it (pooled trials, cohort studies, laboratory work), the reviews that pool most studies first; then what is not shown or is disputed; then any harms or limits on intake the passages give. Say when evidence only shows an association. Leave out, or put last in a clause, a finding on one narrow patient group.`;

// a question that only describes its subject is answered step by step, or the first plausible name is taken
const STEPS = `
This question describes someone or something without naming it. Write 3 to 5 sentences, one for each step, each with its citation: first who or what the passages say outright did the thing named, and in whose government or company or in what setting; then what is asked about that person or thing, with full dates; then, if the question's description does not fit exactly (the person never held that office, say), state that and give the same facts for the one it most likely means. An event before someone took office did not happen under them.`;

// "Analyze the Geological Survey of Queensland gold production records for the Hodgkinson Goldfield":
// the agency only keeps the records, and a search on its name finds articles on the agency
const KEEPER = /\b(?:survey|bureau|agency|office|institute|authority|department|ministry|administration|commission|board|service|council|archives?|registry|organi[sz]ation)\b/i;
const HELD = /^(.*?)\b(records?|data|datasets?|statistics|figures|estimates|reports?|returns)\s+(?:for|of|on|about|from|in|at)\s+(?:the\s+)?(.+)$/i;
/** { keeper, topic, subject } when a question asks for the records an agency holds on a named place or thing, else null. */
export function heldRecords(q) {
  const m = String(q).replace(/\s*\([A-Z][A-Z\d-]+\)/g, '').replace(/[?!.]+\s*$/, '').match(HELD);
  if (!m) return null;
  const NAME = /\p{Lu}[\p{L}\d'’-]*(?:\s+(?:(?:of|the|and|&|for)\s+)*\p{Lu}[\p{L}\d'’-]*)+/gu;
  const keeper = (m[1].match(NAME) ?? []).map((n) => n.replace(/^(?:Please\s+)?(?:Analy[sz]e|Assess|Evaluate|Examine|Review|Summari[sz]e|Describe|Explain|Compare|Discuss|Investigate|Explore)\s+(?:the\s+)?/i, '')).find((n) => KEEPER.test(n));
  const subject = m[3].match(/^\p{Lu}[\p{L}\d'’-]*(?:\s+(?:(?:of|the|and|&)\s+)*\p{Lu}[\p{L}\d'’-]*)*/u)?.[0];
  const topic = keeper && m[1].slice(m[1].indexOf(keeper) + keeper.length).replace(/^['’]s?\b/, '').replace(/[^\p{L}\p{N}\s-]/gu, ' ').trim().toLowerCase();
  return keeper && subject && topic ? { keeper, topic, subject } : null;
}
const RECORDS = `
This question asks about the records an agency holds. Write 6 to 9 sentences: open with the overall picture the figures give for the place or thing asked about; then every production or measurement figure the passages state for it, each with its unit, its period and the mine, area or series it belongs to, in order of time; then the trend they show (start, peak, decline) and what explains it; then the geology or setting in a sentence, if given; then how far the figures can be compared (a total for the whole field or one mine, part of the period, ore or metal). Never add up figures or present one mine's output as the whole field's. End with one sentence saying which body holds the official records and that these figures come from the cited passages, not from that body's own dataset, unless a passage is that dataset.`;

/** The numbers of the passages an answer cites. */
export const citedIn = (answer) => new Set([...splitCites(answer).matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1])));

/** The answer with its passages numbered from 1 in the order it cites them, and those passages. */
export function renumber(answer, ev) {
  const text = splitCites(answer);
  const order = [...citedIn(text)].filter((k) => ev[k - 1]);
  return { answer: text.replace(/\[(\d+)\]/g, (m, k) => (order.includes(Number(k)) ? `[${order.indexOf(Number(k)) + 1}]` : m)), used: order.map((k) => ev[k - 1]) };
}

/** Check a model answer: it must cite, and only passages that exist. */
export function groundedAnswer(text, n) {
  let answer;
  try { answer = String(JSON.parse(String(text).replace(/<think>[\s\S]*?<\/think>/g, '').replace(/```(?:json)?/g, '').match(/\{[\s\S]*\}/)?.[0] ?? '').answer ?? '').trim(); answer = splitCites(answer); } catch { return null; }
  const cited = [...answer.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1]));
  if (answer.length < 30 || answer.length > 3600 || !cited.length || cited.some((k) => k < 1 || k > n)) return null;
  return answer;
}

const QWORDS = new Set('in which what when where who whom whose why how was were is are did does do the a an of to for on at by with and or years year about'.split(' '));
// the wording of the request itself: "Provide a comprehensive research synthesis on X" is about X
const REQUEST = /^\s*(?:please\s+)?(?:(?:can|could)\s+you\s+)?(?:provide|give(?:\s+me)?|write|prepare|produce|create|present|summari[sz]e|synthesi[sz]e|review|conduct|do)\s+(?:(?:an?|the|me|comprehensive|detailed|in-depth|thorough|brief|short|concise|complete|full|critical|technical|current|latest|recent|research|literature|evidence|scientific|academic|synthesis|summary|overview|review|analysis|report|comparison|survey|findings|state|of|art)\s+)*(?:on|of|about|into|for|regarding|comparing|covering)\s+/i;
export const subjectOf = (q) => { const s = topicOf(q).replace(REQUEST, ''); return s.trim().length > 3 ? s : q; };

/** The question's key words, for a Wikipedia search. */
export const keyWords = (q) => subjectOf(q).replace(/^\s*(?:please\s+)?(?:compare|analy[sz]e|assess|evaluate|examine|explain|describe|discuss|investigate|explore|outline)\s+/i, '').replace(/\s*\([A-Z][A-Z\d-]+\)/g, '').replace(/[?!.]+$/, '').split(/\s+/).filter((w) => !QWORDS.has(w.toLowerCase())).join(' ');

/** Technical names (zkEVM, BERT, GPT-4): words with a capital after the first letter. */
export const technicalNames = (q) => [...new Set((subjectOf(q).match(/[\p{L}\p{N}][\p{L}\p{N}-]*/gu) ?? []).filter((w) => w.length > 2 && /\p{L}.*\p{Lu}/u.test(w) && /^[\p{L}\p{N}-]+$/u.test(w)))].slice(0, 3);
const RESEARCHY = /^\s*(?:please\s+)?(?:investigate|explore|examine|study|survey|discuss)\b|\b(?:formal (?:verification|semantics|methods?|proofs?)|research|papers?|literature|state[- ]of[- ]the[- ]art|benchmarks?|algorithms?|preprints?|arxiv|synthesis)\b/i;
// explaining, comparing or tracing causes: papers add to what an encyclopedia article says
const EXPLAINS = /\b(?:causes?|consequences?|impacts?|effects?|compar\w+|versus|vs|how (?:do|does|is|are)|why|explain|mechanisms?|measure\w*)\b/i;
const low = (s) => s.toLowerCase();

// the word itself or a near form of it ("pruning", "pruned"), never a piece of another ("rent" in "current")
const wordRe = (w) => new RegExp(`(?<![\\p{L}\\p{N}])${(w.length > 6 ? low(w).replace(/(?:ing|ed|es|s)$/, '') : low(w).replace(/s$/, '')).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\p{L}{0,4}(?![\\p{L}\\p{N}])`, 'iu');
const has = (p, w) => wordRe(w).test(`${p.title} ${p.abstract}`);
// say little about what a paper is on
const VAGUE = /^(?:models?|systems?|approach(?:es)?|frameworks?|techniques?|strateg(?:y|ies)|mechanisms?|based|using|analysis|study|studies|design|performance|applications?|challenges?|solutions?|impacts?|effects?|different|their)$/;
// what is asked of a subject, or where: a paper sharing only these is about something else
const ASIDE = /^(?:investigat\w*|explor\w+|examin\w*|discuss\w*|survey|role|main|major|causes?|consequences?|effectiveness|reduc\w+|improv\w+|scientists?|researchers?|measure\w*|classif\w+|explain|compar\w+|european|union|united|states|kingdom|countries|world|global|does|really|important)$/;
const asPassage = (p) => ({ title: `${p.via ?? 'arXiv'} ${p.year}: ${p.title}`, url: p.url, text: clip(p.abstract, 1800), paper: true });

/**
 * Up to five papers stating the first key word and at least two others (one, when only one other is
 * asked), so that each key word some paper covers is covered, then the ones stating most of them.
 */
export function pickPapers(found, ws) {
  const [main, ...others] = ws;
  // a word few of the papers state says more about the question than one most of them do
  const weight = new Map(others.map((w) => [w, Math.log(1 + found.length / (1 + found.filter((p) => has(p, w)).length))]));
  const value = (x) => x.hits.reduce((n, w) => n + weight.get(w) * (wordRe(w).test(x.p.title) ? 3 : 1), 0);
  const scored = found.filter((p) => has(p, main))
    .map((p) => ({ p, hits: others.filter((w) => has(p, w)), title: ws.filter((w) => wordRe(w).test(p.title)).length }))
    .filter((x) => x.hits.length >= Math.min(2, others.length) && x.title > 0)
    .sort((a, b) => value(b) - value(a));
  const out = scored.slice(0, 2);
  for (const w of others) if (!out.some((x) => x.hits.includes(w))) { const x = scored.find((y) => !out.includes(y) && y.hits.includes(w)); if (x) out.push(x); }
  for (const x of scored) if (out.length < 5 && !out.includes(x)) out.push(x);
  return out.slice(0, 5).map(({ p }) => asPassage(p));
}

/**
 * Papers from arXiv; when it cannot be read or has none on the question, from OpenAlex. `unread`
 * collects the sources that failed, so an answer never passes a failed search off as an empty one.
 */
async function papersFor(question, unread) {
  const held = heldRecords(question);
  if (held) return (await publishedFor([low(held.subject).split(/\s+/)[0], held.topic.split(/\s+/)[0]], unread)).slice(0, 3);
  const assess = wantsAssessment(question);
  const explains = !RESEARCHY.test(question) && !assess;
  if (explains && !EXPLAINS.test(question)) return [];
  const key = [...new Set(low(keyWords(question)).match(/[\p{L}\p{N}-]{4,}/gu) ?? [])].filter((w) => !VAGUE.test(w) && !ASIDE.test(w));
  const preprints = () => (!RESEARCHY.test(question) ? [] : arxivFor(question).catch((err) => { console.error(`arXiv failed: ${err.message}`); unread.push('arXiv'); return []; }));
  // a synthesis covers a field: adopted standards and journal papers as well as preprints
  if (wantsSynthesis(question) && (!technicalNames(question).length || /\bstandards?\b/i.test(question))) {
    const [pre, pub, std] = await Promise.all([preprints(), publishedFor(key, unread), standardsFor(question, key)]);
    return interleave(interleave(pub, pre).slice(0, std.length ? 5 : 7).concat(std), []);
  }
  if (explains) return (await publishedFor(key, [])).slice(0, 3);
  // no technical name: a subject outside computing and physics, where journals say more than arXiv
  if (!technicalNames(question).length && !assess) {
    const [pre, pub] = await Promise.all([preprints(), publishedFor(key, unread)]);
    return interleave(pub, pre).slice(0, 5);
  }
  // a named technology: journals and conferences searched by its name and what is asked of it
  const [name] = technicalNames(question);
  if (name && !assess) {
    const others = key.filter((w) => w !== low(name) && !/^[a-z]{1,5}$/.test(w)).slice(0, 3);
    const [pre, pub] = await Promise.all([preprints(), others.length ? publishedFor([low(name), ...others], unread) : []]);
    return interleave(pub, pre).slice(0, 7);
  }
  const found = await preprints();
  return found.length ? found : publishedFor(key, unread);
}

/** Two ranked lists as one, best of each first, without a paper both hold. */
export function interleave(a, b) {
  const seen = new Set();
  const name = (p) => low(p.title.replace(/^\S+ \S+: /, '')).replace(/[^\p{L}\p{N}]/gu, '').slice(0, 60);
  return Array.from({ length: Math.max(a.length, b.length) }, (_, i) => [a[i], b[i]]).flat()
    .filter((p) => p && !seen.has(name(p)) && seen.add(name(p)));
}

/** For a question on standards: up to four issued ones whose title names its subject. */
async function standardsFor(question, key) {
  if (!/\bstandards?\b/i.test(question)) return [];
  const subject = key.filter((w) => !/^standards?$/.test(w));
  if (!subject.length) return [];
  const all = await crossrefStandards(subject.slice(0, 5).join(' ')).catch((err) => { console.error(`Crossref standards failed: ${err.message}`); return []; });
  const seen = new Set();
  return all.filter((s) => subject.slice(0, 2).every((w) => wordRe(w).test(s.title)) && !seen.has(low(s.title)) && seen.add(low(s.title))).slice(0, 4)
    .map((s) => ({ title: `Issued standard: ${s.title}`, text: `${s.title}. A standard published by ${s.publisher}. Only its title and publisher are known here, not its contents.`, url: s.url, paper: true }));
}

/** Published papers from OpenAlex, or from Crossref when it cannot be read or has none. */
async function publishedFor(key, unread) {
  if (key.length < 2) return [];
  const words = key.slice(0, 7).join(' ');
  const more = await openAlexPapers(words).catch((err) => { console.error(`OpenAlex failed: ${err.message}`); unread.push('OpenAlex'); return []; });
  const picked = pickPapers(more, key);
  if (picked.length) return picked;
  return pickPapers(await crossrefPapers(words).catch((err) => { console.error(`Crossref failed: ${err.message}`); unread.push('Crossref'); return []; }), key);
}

/** Up to three arXiv abstracts that state the question's technical names and most of its other words. */
async function arxivFor(question) {
  const names = technicalNames(question);
  const ws = [...new Set(low(keyWords(question)).match(/[\p{L}\p{N}-]{4,}/gu) ?? [])].filter((w) => !/^(?:between|versus|research|papers?|literature|latest|recent|current|compare|comparison|methods?|says?|shows?|type)$/.test(w));
  // no technical name: papers on the first key word that also state some of the others. Asking for
  // all of them at once finds nothing for a question that joins two subjects ("pruning and rent")
  if (!names.length) {
    const key = ws.filter((w) => !VAGUE.test(w));
    return key.length < 2 ? [] : pickPapers(await arxivPapers(key.slice(0, 1), key.slice(1, 7), 25), key);
  }
  const terms = names.slice(0, 2);
  const others = ws.filter((w) => !names.some((n) => low(n) === w)).slice(0, 4);
  let found = await arxivPapers(terms, others);
  if (!found.length && others.length) found = await arxivPapers(terms);
  return found.map((p) => ({ p, n: ws.filter((w) => has(p, w)).length + terms.filter((w) => low(p.title).includes(low(w))).length * 2 }))
    .filter(({ p }) => terms.every((w) => has(p, w)))
    .sort((a, b) => b.n - a.n).slice(0, wantsSynthesis(question) ? 5 : 3)
    .map(({ p }) => asPassage(p));
}

// "passed by a man who was prime minister when?": the subject is only described, so a search on the
// question's words finds articles on prime ministers in general
const NESTED = /\b(?:man|woman|person|author|writer|director|actor|actress|singer|band|politician|scientist|company|team|country|city|state|film|book|novel|someone)\s+(?:who|that|which|whose|where)\b|\S\s+(?:whose|of which|in which|by whom)\b/i;
export const isNested = (q) => NESTED.test(q);
export function titlesIn(reply) {
  try { return [...new Set(JSON.parse(String(reply).replace(/<think>[\s\S]*?<\/think>/g, '').match(/\{[\s\S]*\}/)[0]).titles.map((t) => String(t).trim()).filter((t) => t && t.length < 160))].slice(0, 4); } catch { return []; }
}
/** The longest name a question gives: "Distribution of Industry" in "The Distribution of Industry act was passed by ...". */
export const nameIn = (q) => (String(q).match(/\b\p{Lu}[\p{L}\d'’-]*(?:\s+(?:(?:of|the|de|van|von|da|and|&|for|in)\s+){0,2}\p{Lu}[\p{L}\d'’-]*)+/gu) ?? [])
  .map((n) => n.replace(/^(?:The|A|An|In|Who|What|Which|When|Where|Was|Is|Did|Does)\s+(?:of\s+)?/, '')).filter((n) => /\s/.test(n)).sort((a, b) => b.length - a.length)[0] ?? null;

const WORK = /\b(film|movie|novel|book|song|album|(?:television|TV) series|play|opera|band|video game)\s+["“'‘]?(\p{Lu}[\p{L}\d'’:-]*(?:\s+(?:(?:of|the|a|an|and|in|to|for|on|&)\s+){0,2}[\p{Lu}\d][\p{L}\d'’:-]*)*)["”'’]?(?:\s*\((\d{4})[^)]*\))?/u;
/** Titles an article on the named film, book or song may have, the most exact first: "Parasite (2019 film)". */
export function workIn(q) {
  const m = String(q).match(WORK);
  if (!m) return null;
  const kind = /movie/i.test(m[1]) ? 'film' : m[1];
  return [m[3] && `${m[2]} (${m[3]} ${kind})`, `${m[2]} (${kind})`, m[2]].filter(Boolean);
}
async function firstPage(titles) {
  const pages = await Promise.all(titles.map((t) => articleText(t).catch(() => null)));
  return pages.find((p) => p && !/\b(?:may|can)\s+(?:also\s+)?refer\s+to\b/i.test(p.text.slice(0, 300)))?.title ?? null;
}

// "Where can you find dna in the body?": the article on the thing itself says where it is; a search on the words finds crime stories
const PLACE = /^\s*where\s+(?:(?:can|could|do|does|would|might|is|are|was|were)\s+)(?:(?:you|we|i|one|people|someone)\s+)?(?:usually\s+|normally\s+|typically\s+)?(?:find\s+)?(?:the\s+|an?\s+)?(.+?)(?:\s+(?:be\s+)?(?:found|located|situated|stored|kept))?(?:\s+(?:in|on|inside|within)\s+(?:the\s+|an?\s+|your\s+|our\s+)?[\p{L}\s-]+)?\s*[?.]*\s*$/iu;
/** The thing a question asks the place of, or null. */
export function placedThing(q) {
  if (!/\b(?:find|found|located|situated|stored|kept)\b/i.test(q)) return null;
  const t = String(q).match(PLACE)?.[1]?.trim();
  return t && t.split(/\s+/).length <= 4 && !/\b(?:first|last|ever|originally)$/i.test(t) && !/^(?:it|they|them|this|that|these|those|he|she|information|out|more)\b/i.test(t) ? t : null;
}

/** Does the article on the thing itself answer on its own? Not when a place is named: "gold" alone does not say where it is found in California. */
export const selfPlaced = (q) => Boolean(placedThing(q)) && !/\s(?:in|on|inside|within)\s+(?!(?:(?:the|a|your|our)\s+)?(?:human\s+|living\s+)?(?:body|cells?)\b)\S/i.test(q);

/** The articles such a question needs: on what it names, and those that join that name to the rest of what is asked. */
async function neededTitles(question) {
  const held = heldRecords(question);
  if (held) {
    const [first] = held.subject.split(/\s+/);
    const found = await Promise.all([search(`"${held.subject}" ${held.topic}`, 5), search(`"${first}" ${low(held.subject.slice(first.length))} ${held.topic}`, 4)].map((p) => p.catch(() => [])));
    return [...new Set(found.flat())].slice(0, 6);
  }
  const work = workIn(question);
  if (work) {
    const [own, said] = await Promise.all([firstPage(work).catch(() => null), llmEnabled() ? askTitles(question) : []]);
    if (own || said.length) return [...new Set([own, ...said].filter(Boolean))].slice(0, 5);
  }
  const placed = placedThing(question);
  if (placed && selfPlaced(question) && !isNested(question)) return [placed];
  if (!isNested(question)) return [];
  const name = nameIn(question);
  const rest = keyWords(question.replace(name ?? '', ' ')).replace(/\b(?:man|woman|person|someone|act)\b/gi, ' ').replace(/[^\p{L}\p{N}\s-]/gu, ' ').replace(/\s+/g, ' ').trim();
  const [own, joined, said] = await Promise.all([
    name ? search(`"${name}"`, 1).catch(() => []) : [],
    name && rest ? search(`"${name}" ${rest}`, 3).catch(() => []) : [],
    llmEnabled() ? askTitles(question) : [],
  ]);
  return [...new Set([...own, ...joined, ...said])].slice(0, 6);
}
async function askTitles(question) {
  return titlesIn(await chat([
    { role: 'system', content: 'Name the English Wikipedia articles needed to answer a question that takes several steps: the thing it names, and each person, work or place it only describes. Reply with JSON only: {"titles": ["...", "..."]}, 2 to 4 exact article titles, the most important first.' },
    { role: 'user', content: question },
  ], { timeoutMs: 6000, maxTokens: 600, light: true }).catch(() => ''));
}

/** Titles of a field's best-known papers as the model remembers them; each must still be found in an index before it is read. */
async function knownTitles(question) {
  if (!llmEnabled()) return [];
  return titlesIn(await chat([
    { role: 'system', content: 'Name the best-known research papers that directly study the subject of a question: the founding ones and the main later systems. Reply with JSON only: {"titles": ["..."]}, up to 4 exact paper titles you are sure exist, the most important first, or [] if unsure.' },
    { role: 'user', content: question },
  ], { timeoutMs: 6000, maxTokens: 700, light: true }).catch(() => ''));
}

/** On cryptography: the archive its papers appear in, by the titles the field knows best and by key words. */
async function cryptoPapers(question) {
  if (!CRYPTO.test(question) || !(wantsSynthesis(question) || RESEARCHY.test(question))) return [];
  const key = [...new Set(low(keyWords(question)).match(/[\p{L}\p{N}-]{3,}/gu) ?? [])].filter((w) => !VAGUE.test(w) && !ASIDE.test(w));
  return (await eprintPapers(await knownTitles(question), key, 5, /\brollups?\b/i.test(question) ? /\brollups?\b|\blayer[- ]?(?:2|two)\b|\bL2s?\b|\bblockchains?\b|\bethereum\b|\bcalldata\b/i : null)).map(asPassage);
}

async function passages(asked, unread, given = []) {
  // in lower case the agency's initials are an ordinary word, and a search finds the article "Who"
  const question = /[a-z]/.test(asked) ? asked.replace(/\bWHO\b/g, 'World Health Organization') : asked;
  const names = technicalNames(question);
  const held = heldRecords(question);
  const lead = await neededTitles(question);
  const [figures, crypto, found, about, wiki] = await Promise.all([
    whoFigures(question).catch((err) => { console.error(`WHO failed: ${err.message}`); return []; }),
    cryptoPapers(question).catch((err) => { console.error(`IACR ePrint failed: ${err.message}`); return []; }),
    papersFor(question, unread).catch(() => []),
    // the article on the named technology itself, which a search on all the key words can miss
    names.length ? wikipediaEvidence(names[0], { query: names[0] }).then((all) => all.filter((e) => low(e.title) === `wikipedia: ${low(names[0])}`)).catch(() => []) : [],
    wikipediaEvidence(question, { query: keyWords(question), lead, name: lead.length ? held?.subject ?? nameIn(question) : null, meaning: wantsMeaning(question) }).catch((err) => { console.error(`Wikipedia failed: ${err.message}`); unread.push('Wikipedia'); return []; }),
  ]);
  // pages that only share the words (a murder case, for DNA and body) have no part in the answer
  if (lead.length && !held && selfPlaced(question) && wiki.length) return wiki.slice(0, 1);
  if (figures.length) return [...figures, ...wiki.filter((e) => !/^Wikipedia: World Health Organization$/.test(e.title)).slice(0, 3), ...given.slice(0, 2)];
  // the archive's own papers lead; the wider search adds at most three beside them
  const papers = crypto.length ? interleave([...crypto, ...found.slice(0, 3)], []) : given.length ? interleave(given, found).slice(0, 5) : found;
  // with papers in hand, an article that never mentions the technical name is about something else
  const every = [...about, ...wiki.filter((e) => !about.some((x) => x.url === e.url))];
  const kept = papers.length && names.length ? every.filter((e) => names.some((n) => low(`${e.title} ${e.text}`).includes(low(n)))) : every;
  if (held) {
    // articles found on the topic alone are about another place
    const on = (e) => low(`${e.title} ${e.text}`).includes(low(held.subject.split(/\s+/)[0]));
    const some = every.filter(on);
    return [...(some.length ? some : every).slice(0, 5), ...papers.filter(on).slice(0, 3)];
  }
  // an evaluation needs both: what the thing is (articles) and what studies found about it (papers)
  if (wantsAssessment(question)) return [...kept.slice(0, 3), ...papers.slice(0, 4)];
  if (wantsSynthesis(question) && papers.length >= 3) return [...papers, ...kept.slice(0, 1)];
  if (!RESEARCHY.test(question) && !given.length) return [...kept.slice(0, lead.length ? 6 : 4), ...papers].slice(0, 7);
  return [...papers, ...kept].slice(0, 7);
}

/** For a question that only describes its subject: the passages' sentences on the thing it names, repeated beside it. */
export function keySentences(question, ev) {
  const name = isNested(question) ? nameIn(question)?.toLowerCase() : null;
  if (!name) return '';
  const said = ev.flatMap((e, k) => e.text.split(/ … |(?<=[a-z)\]"”][.!?])\s+(?=[A-Z"“])/).filter((s) => s.length < 600 && s.toLowerCase().includes(name)).slice(0, 2).map((s) => `[${k + 1}] ${s.trim()}`)).slice(0, 7);
  return said.length ? `\n\nWhat the passages say about "${nameIn(question)}" itself (start from these, and do not contradict them):\n${said.join('\n')}` : '';
}

/** { text, sources } for the question, or null when neither source has anything on it. */
export async function backgroundAnswer(question, unread = [], given = []) {
  const ev = await passages(question, unread, given);
  if (!ev.length) return null;
  const docs = ev.map((e, k) => `[${k + 1}] ${e.title}\n${e.text}`).join('\n\n');
  let answer = null;
  if (llmEnabled()) {
    const held = heldRecords(question);
    const long = held || wantsAssessment(question) || wantsSynthesis(question);
    const messages = [{ role: 'system', content: SYSTEM + (ev.some((e) => e.figures) ? FIGURES : held ? RECORDS : wantsAssessment(question) ? ASSESS : wantsSynthesis(question) ? SYNTH : isNested(question) ? STEPS : asksWhen(question) ? DATE : wantsMeaning(question) ? WHY : broadHealthSubject(question) ? BROAD : '') }, { role: 'user', content: `Question: ${question}\n\n${docs}${keySentences(question, ev)}` }];
    const t0 = Date.now();
    const ask = (m, timeoutMs) => chat(m, { maxTokens: long ? 3000 : 1500, timeoutMs }).catch((err) => { console.error(`background answer failed: ${err.message}`); return null; });
    const text = await ask(messages, 15000);
    answer = text && groundedAnswer(text, ev.length);
    // a reply without usable citations is asked for once more, as bare quotations answer nothing
    if (text && !answer) {
      console.error(`background answer rejected: ${clip(text.replace(/\s+/g, ' '), 200)}`);
      const left = 18000 - (Date.now() - t0);
      const again = left > 4000 ? await ask([...messages, { role: 'assistant', content: text }, { role: 'user', content: `That reply cannot be used. Reply again as JSON {"answer": "..."} in under 3000 characters, with a passage number from [1] to [${ev.length}] after every fact, also when saying what the passages do not cover.` }], left) : null;
      answer = again && groundedAnswer(again, ev.length);
    }
  }
  // what the articles beside official figures do not say is no part of the answer
  if (answer && ev.some((e) => e.figures)) answer = answer.replace(/\s*(?:The|None of the) other passages\b[^.]*\.(?=\s|$)/g, '').trim();
  if (answer) answer = ownUnits(answer, ev);
  // only what the answer rests on is listed as a source
  const cited = answer ? renumber(answer, ev) : null;
  if (cited) answer = cited.answer;
  const used = (cited?.used ?? ev).map((e, k) => ({ e, k: k + 1 }));
  const refs = used.map(({ e, k }) => `[${k}] ${e.title.replace(/^Wikipedia: /, '')} (${e.url})`).join('; ');
  const text = answer
    ? `${answer} Sources: ${refs}. (Answer written by a language model, ${llmModel()}, from these passages, which this service fetched itself.)`
    : `From ${ev[0].paper ? ev[0].title.split(' ')[0] : 'Wikipedia'}: ${ev.slice(0, 2).map((e, k) => `[${k + 1}] ${e.title.replace(/^Wikipedia: /, '')}: ${clip(e.text, 500)}`).join(' ')} Sources: ${refs}.`;
  return { text, sources: used.map(({ e }) => e.url), modelWritten: Boolean(answer), papers: used.filter(({ e }) => e.paper).length };
}
