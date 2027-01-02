// RESEARCH_QUERY_GENERAL: registered trials for a condition or product, by EU/UK country, phase, status.
import { clip, InputError } from '../http.js';
import { COUNTRIES, NON_CTIS, parseTrialQuestion } from '../parse.js';
import { guidelinesFor, healthReviewsFor } from '../sources/pubmed.js';
import { ctisTrials } from '../sources/ctis.js';
import { isrctnTrials } from '../sources/isrctn.js';
import { ctgovTrials, worldTrials } from '../sources/ctgovsearch.js';
import { NCT_QUESTION, nctAnswer } from './nctlookup.js';
import { trialsTestingAnswer } from './ctgovask.js';
import { ISRCTN_QUESTION, isrctnAnswer } from './isrctnlookup.js';
import { outcomeAnswer } from './outcome.js';
import { designsAnswer } from './designs.js';
import { fifaAnswer } from './fifaranking.js';
import { gsqAnswer } from '../sources/gsq.js';
import { namesNoCondition, registerCounts } from './registercounts.js';
import { EUCT_QUESTION, euctAnswer } from './euctlookup.js';
import { EUDRACT_RE, eudractAnswer } from './eudractlookup.js';
import { asksForEvidence, asksForFigures, broadHealthSubject, describeLiterature, healthQuestion, literature, onSubject, summarise, topicOf } from './literature.js';
import { chat, llmEnabled, llmModel } from '../sources/llm.js';
import { citationAnswer, quotedPaper } from './citation.js';
import { compoundAnswer } from './pubchemcheck.js';
import { catalogueAnswer, catalogueAsked } from './catalogue.js';
import { namedPaper, paperAnswer } from './paperlookup.js';
import { backgroundAnswer } from './background.js';
import { geneAnswer } from './genelookup.js';
import { missingAnswer } from './missing.js';
import { namedTrialAnswer } from './namedtrial.js';

const SHOW = 12;
const HISTORY = /^\s*(?:who (?:was|were|is|first|discovered|invented|developed|isolated|proposed|coined|described|introduced|won|founded|identified|synthesi[sz]ed|created|wrote)|when (?:was|were|did)|(?:in|on) (?:which|what) (?:year|date|decade|century|country|city)|where (?:was|were))\b/i;
const iso = (c) => (c === '*EU' ? 'EU' : COUNTRIES[c]?.[0] ?? c);
const phaseLabel = (ps) => (ps.length ? `phase ${ps.length > 1 && ps.every((p, i) => i === 0 || p === ps[i - 1] + 1) ? `${ps[0]}-${ps.at(-1)}` : ps.join('/')}` : 'any phase');

function tally(trials) {
  const m = {};
  for (const t of trials) m[t.status] = (m[t.status] ?? 0) + 1;
  return Object.entries(m).sort((a, b) => b[1] - a[1]).map(([s, n]) => `${n} ${s.toLowerCase()}`).join('; ');
}

function line(t) {
  const bits = [t.phases.length ? `Phase ${t.phases.join('/')}` : null, t.status, t.countries.map(iso).join('/'), t.enrolment ? `${t.enrolment} participants` : null, t.sponsor].filter(Boolean);
  return `${t.id} "${clip(t.short_title && t.short_title.length > 8 ? `${t.short_title}: ${t.title}` : t.title, 110)}" (${bits.join('; ')})`;
}

/** The brief of a written answer: its first sentence, which says what was asked, not the question again. */
export function answerBrief(text) {
  const plain = String(text ?? '').replace(/\s*(?:\[\d+\](?:\s*(?:,|and)\s*(?=\[))?)+/g, '').replace(/\*\*/g, '').trim();
  const first = plain.match(/^.*?[^\s.]{3,}[.!?](?=\s+[A-Z"“(]|$)/s)?.[0] ?? plain;
  return clip(first.replace(/\s+/g, ' '), 80);
}

/** An everyday question ("the chemical symbol for gold"): answered as such, though a register holds trials that name its words. */
export const everyday = (question, { health, trialQuestion, wantsEvidence }) => !health && !trialQuestion && !wantsEvidence
  && /^\s*(?:in|on|at|for|to|from|by)?\s*(?:what|which|who|whose|whom|when|where|why|how)\b|^\s*(?:is|are|was|were|does|do|did|can)\b[^?]*\?\s*$/i.test(question) && !/\b(?:treat\w*|patients?|drugs?|medicines?|therap\w*|diseases?)\b/i.test(question);

async function runResearch(input) {
  const question = String(input.question ?? input.query ?? input.q ?? '').trim();
  if (!question) throw new InputError('question is required');
  if (question.length > 1000) throw new InputError('question is longer than 1000 characters');
  // a named ClinicalTrials.gov study ("NCT02366663"): answered from its own record
  if (NCT_QUESTION.test(question)) {
    const n = await nctAnswer(question);
    if (n) return n;
  }
  // a named EU trial ("2024-515539-31-00"): answered from its CTIS record
  if (EUCT_QUESTION.test(question)) {
    const e = await euctAnswer(question);
    if (e) return e;
  }
  // an older EU trial ("EudraCT 2020-005444-35"): answered from the EU Clinical Trials Register
  if (question.match(EUDRACT_RE)) {
    const e = await eudractAnswer(question);
    if (e) { console.log(JSON.stringify({ rq: clip(question, 600), brief: e.brief, sources: e.source_count })); return e; }
  }
  // a trial named by its ISRCTN number: answered from its own record
  if (ISRCTN_QUESTION.test(question)) {
    const i = await isrctnAnswer(question).catch((err) => { console.error(`ISRCTN lookup failed: ${err.message}`); return null; });
    if (i) return i;
  }
  // which trials test a treatment in a condition: counted and listed from ClinicalTrials.gov
  const testing = await trialsTestingAnswer(question).catch((err) => { console.error(`trials lookup failed: ${err.message}`); return null; });
  if (testing) return testing;
  // "that release" with nothing attached or named: said plainly, not searched for
  const missing = missingAnswer(question);
  if (missing) return missing;
  // a named human gene: from its HGNC, NCBI Gene and UniProt records
  const gene = await geneAnswer(question).catch((err) => { console.error(`gene lookup failed: ${err.message}`); return null; });
  if (gene) return gene;
  // a compound's formula, molar mass or CAS number: from its PubChem record, not from trials of it
  const compound = await compoundAnswer(question).catch((err) => { console.error(`PubChem lookup failed: ${err.message}`); return null; });
  if (compound) return compound;
  // the current FIFA ranking changes every few weeks: read from its table, not from article text
  const site = await gsqAnswer(question).catch((err) => { console.error('Queensland record not read:', err.message); return null; });
  if (site) return site;
  const fifa = await fifaAnswer(question).catch(() => null);
  if (fifa) return fifa;
  // how a company's own trial will turn out: from its register entries and posted results
  const outcome = await outcomeAnswer(question).catch(() => null);
  if (outcome) return outcome;
  // whether observational and randomised evidence agree: the main studies of each kind, side by side
  const designs = await designsAnswer(question).catch((err) => { console.error(`designs answer failed: ${err.message}`); return null; });
  if (designs) return designs;
  // what a trial known by its short name found: from its own papers, not a register list
  const named = await namedTrialAnswer(question).catch((err) => { console.error(`named trial answer failed: ${err.message}`); return null; });
  if (named) return named;
  // which journal, year or authors a named paper has: from its bibliographic record
  // what one catalogue of citations records about a paper is read from that catalogue
  if (catalogueAsked(question)) {
    const named = namedPaper(question);
    const entry = await catalogueAnswer(question, named?.doi || named?.pmid ? named : await quotedPaper(question).catch(() => null)).catch(() => null);
    if (entry) return entry;
  }
  const cite = await citationAnswer(question).catch(() => null);
  if (cite) return cite;
  // one paper named by its quoted title:
  const quoted = namedPaper(question)?.pmid || namedPaper(question)?.doi ? null : await quotedPaper(question).catch(() => null);
  const titled = quoted ? await paperAnswer(question, llmEnabled() ? chat : null, quoted).catch(() => null) : null;
  if (titled) return titled;
  // one paper named by author, PMID or DOI: answered from its own record
  const paper = await paperAnswer(question, llmEnabled() ? chat : null).catch(() => null);
  if (paper) return paper;
  // "Who discovered the structure of insulin, and when?": history, not evidence, even on a health subject
  if (HISTORY.test(question) && !/\b(?:trials?|recruit\w*|enrol\w*|sponsor\w*|evidence|meta-?analys\w*|pmids?)\b/i.test(question)) {
    const past = await backgroundAnswer(question, []).catch(() => null);
    if (past?.modelWritten) return { answer: past.text, brief: answerBrief(past.text), source_count: past.sources.length, sources: past.sources, parsed: null, as_of: new Date().toISOString().slice(0, 10), ctis: null, isrctn: null };
  }
  const q = parseTrialQuestion(topicOf(question));
  // places or phases but no condition: a question about the registers themselves
  if (q.countries.length && /\b(?:trials?|stud(?:y|ies)|registr\w*|registers?)\b/i.test(question) && namesNoCondition(q.condition)) {
    const counts = await registerCounts(q).catch(() => null);
    if (counts) return counts;
  }
  let noPubMed = false;
  const health = healthQuestion(question);
  const wantsEvidence = asksForEvidence(question) || (health && asksForFigures(question));
  // "studies", "phase" and "register" are everyday words outside health
  const trialQuestion = q.phases.length > 0 || /\b(?:trials?|recruit\w*|enrol\w*|ctis|eudract|isrctn|clinicaltrials)\b/i.test(question) || (health && /\b(?:stud(?:y|ies)|registr\w*|sponsor\w*|phase)\b/i.test(question));
  // guidelines, comparisons and explanations need more than the conclusions of a few trials
  const overview = health && !trialQuestion && llmEnabled() && /\b(?:guidelines?|overview|explain|describe|compare|comparison|mechanisms?|how (?:do|does|is|are))\b|^\s*what (?:is|are)\b/i.test(question) && !/\b(?:evidence|efficacy|meta-?analys\w*|systematic|cochrane|pmids?)\b/i.test(question);
  const litP = wantsEvidence
    ? literature(question).then(async (lit) => {
      // outside health PubMed matches on loose words: only papers on the subject itself are kept
      if (lit && !health) { lit.articles = onSubject(question, lit.articles); if (!lit.articles.length) return null; }
      if (lit && health && !overview && llmEnabled()) lit.summary = await summarise(question, lit, chat).catch(() => null);
      return lit;
    }).catch(() => { noPubMed = true; return null; })
    : null;
  if (!q.condition || q.condition.length < 3) throw new InputError('no condition or product could be read from the question; name one, e.g. "phase III trials for psoriasis in Germany"');

  const euCountries = q.countries.filter((c) => !NON_CTIS.has(c));
  const nonEu = q.countries.filter((c) => NON_CTIS.has(c));
  const askCtis = !q.countries.length || euCountries.length > 0;
  const today = new Date().toISOString().slice(0, 10);

  const [ctis, isrctn] = await Promise.allSettled([
    askCtis ? ctisTrials({ term: q.condition, countries: euCountries.filter((c) => c !== '*EU'), phases: q.phases, status: q.status }) : null,
    isrctnTrials({ term: q.condition, countries: q.countries, phases: q.phases, status: q.status }),
  ]);
  const failed = [];
  if (ctis.status === 'rejected') failed.push(`EU CTIS (${ctis.reason.message})`);
  if (isrctn.status === 'rejected') failed.push(`ISRCTN (${isrctn.reason.message})`);
  // ISRCTN down: ClinicalTrials.gov also lists UK and Swiss sites, so it stands in and is named as such
  const nation = question.match(/\b(?:Scotland|Wales|Northern Ireland|England)\b/i)?.[0];
  // no place asked and none found in Europe: the largest register is worldwide
  const world = trialQuestion && !q.countries.length && !(ctis.value?.trials.length) && !(isrctn.value?.trials.length)
    ? await worldTrials({ term: q.condition, phases: q.phases, status: q.status }).catch(() => null) : null;
  const g = world?.total ? world : isrctn.status === 'rejected' && q.countries.length
    ? await ctgovTrials({ term: q.condition, places: (nonEu.length ? nonEu : euCountries.filter((x) => x !== '*EU')).map((x) => (x === 'United Kingdom' && nation) || x), phases: q.phases, status: q.status }).catch(() => null)
    : null;
  const lit = litP ? await litP : null;
  if ((!askCtis || ctis.status === 'rejected') && isrctn.status === 'rejected' && !lit && !g) {
    const err = new Error(`no register could be read: ${failed.join('; ')}`);
    err.upstream = true;
    throw err;
  }
  const c = ctis.status === 'fulfilled' ? ctis.value : null;
  const i = isrctn.status === 'fulfilled' ? isrctn.value : null;

  const L = lit ? describeLiterature(lit) : null;

  const registersRead = [c && 'EU CTIS', i && 'ISRCTN'].filter(Boolean);

  // not a trials or evidence question and the registers have nothing: answer it from Wikipedia
  // ("improve" or "reduce" alone does not make a question medical: PubMed had nothing on it either)
  const inRegisters = Boolean(c?.trials.length || i?.trials.length);
  // asked for guidelines: the guidelines themselves are read ahead of trials and reviews
  const guides = overview && /\bguidelines?\b|\brecommend/i.test(question) ? await guidelinesFor(q.condition, question).catch(() => []) : [];
  // "health benefits of green tea": reviews of all its effects, not the first few trials that name it
  const broad = overview && !guides.length ? broadHealthSubject(question) : null;
  const reviews = broad ? await healthReviewsFor(broad).catch(() => []) : [];
  const studies = reviews.length > 1 ? reviews : [...guides, ...reviews, ...(lit?.articles ?? [])];
  const pubmed = studies.slice(0, guides.length ? 5 : 4).map((a) => ({ title: `PubMed ${a.year}: ${a.title}`, url: a.url, text: clip(a.abstract || a.conclusion, 1800), paper: true }));
  if (!trialQuestion && (overview || everyday(question, { health, trialQuestion, wantsEvidence }) || (!inRegisters && (!L || !health)))) {
    const unread = [];
    const bg = await backgroundAnswer(question, unread, pubmed).catch(() => null);
    if (bg && (bg.modelWritten || !overview || (!L && !inRegisters))) {
      if (noPubMed) bg.text += ' PubMed could not be read just now, so published trials and reviews are not covered.';
      const brief = bg.modelWritten ? answerBrief(bg.text) : clip(`${bg.papers ? 'papers+' : ''}wiki ${bg.sources.length}: ${question}`, 80);
      return {
        answer: bg.papers ? bg.text : `${bg.text} ${health && wantsEvidence && registersRead.length ? `No clinical trial matching this question is registered in ${registersRead.join(' or ')} as of ${today}.` : ''}`.trim(),
        brief, source_count: bg.sources.length, sources: bg.sources, parsed: q, as_of: today, ctis: null, isrctn: null,
      };
    }
    // a technical request with nothing found: say so, rather than report an empty trials register
    if (!L && !inRegisters && /\b(?:research synthesis|literature|algorithms?|protocols?|benchmarks?|software|blockchain|network|engineering)\b/i.test(question)) {
      return { answer: `No source this service read (${['Wikipedia', 'arXiv', 'OpenAlex'].filter((x) => !unread.includes(x)).concat(registersRead).join(', ')}) returned anything on "${clip(question, 200)}" as of ${today}, so no finding is reported.${unread.length ? ` ${unread.join(' and ')} could not be read just now, so papers there may have been missed: ask again shortly.` : ''} That is a limit of this search, not evidence that nothing is published.`, brief: clip(`No source found: ${question}`, 80), source_count: 0, sources: [], parsed: q, as_of: today, ctis: null, isrctn: null };
    }
  }

  const where = q.countries.length ? q.countries.map((x) => (x === '*EU' ? 'the EU/EEA' : x)).join(', ') : 'any country';
  const scope = `"${q.condition}", ${phaseLabel(q.phases)}${q.status ? `, ${q.status}` : ''}, sites in ${where}`;
  const parts = [];
  // "What is X and which trials use it?": the first half is answered too
  const first = trialQuestion && !lit?.summary && /^\s*(?:what (?:is|are)|explain|describe|how do(?:es)?)\b.*\b(?:and|,)\s.*\btrials?\b/i.test(question)
    ? await backgroundAnswer(question.replace(/\s*(?:,|\band\b)\s+(?:which|what|are|is|how many|list|find)\b[^?]*\btrials?\b.*$/i, '?'), [], pubmed).catch(() => null) : null;
  if (first) parts.push(first.text);
  if (lit?.summary) parts.push(`Answer: ${lit.summary} (Summary written by a language model, ${llmModel()}, from the abstracts cited below.)`);
  if (L && wantsEvidence) parts.push(L.text);
  // an evidence question the registers have nothing for: one line, not an empty register report
  const noTrials = L && wantsEvidence && !(c?.trials.length) && !(i?.trials.length);
  if (noTrials) { if (registersRead.length) parts.push(`No matching trial is registered in ${registersRead.join(' or ')} as of ${today}.`); }
  else parts.push(`As of ${today}, registered trials for ${scope}.`);
  if (noTrials) { /* nothing more to say about the registers */ } else if (c) {
    parts.push(`EU CTIS: ${c.trials.length} trial${c.trials.length === 1 ? '' : 's'}${c.trials.length ? ` (${tally(c.trials)})` : ''}${c.truncated ? `; read the ${c.read} most recent of ${c.register_total} matches, so older trials may be missing` : ''}.`);
    if (c.trials.length) parts.push(`Most recent decisions: ${c.trials.slice(0, 3).map(line).join('; ')}.`);
  } else if (askCtis) parts.push('EU CTIS could not be read just now.');
  if (noTrials) { /* as above */ } else if (i) {
    parts.push(`ISRCTN: ${i.trials.length} trial${i.trials.length === 1 ? '' : 's'}${i.trials.length ? ` (${tally(i.trials)})` : ''}, matched on ${i.matched_by}${i.truncated ? `; read the ${i.limit} most relevant of ${i.register_total} matches` : ''}.`);
    if (i.trials.length) parts.push(`Most recently updated: ${i.trials.slice(0, 3).map(line).join('; ')}.`);
  } else parts.push('ISRCTN could not be read just now.');
  if (g && !noTrials) {
    const at = nonEu.length ? nonEu.map((x) => (x === 'United Kingdom' && nation) || x).join(' or ') : 'the countries asked about';
    parts.push(world?.total ? `ClinicalTrials.gov (worldwide): ${g.total} trial${g.total === 1 ? '' : 's'} matching "${world.matched}". Most recently updated: ${g.trials.slice(0, 5).map(line).join('; ')}.` : `ClinicalTrials.gov, read in its place: ${g.total} trial${g.total === 1 ? '' : 's'} with a site in ${at}.${g.trials.length ? ` Most recently updated: ${g.trials.slice(0, 5).map(line).join('; ')}.` : ''}`);
  }
  if (nonEu.length && askCtis === false) parts.push(`${nonEu.join(' and ')} ${nonEu.length > 1 ? 'are' : 'is'} not in CTIS, so ${nonEu.length > 1 ? 'their' : 'its'} trials ${g ? 'would normally ' : ''}come from ISRCTN.`);
  else if (nonEu.length) parts.push(`The UK and Switzerland are not in CTIS; their trials here ${g ? 'would normally ' : ''}come from ISRCTN.`);
  if (L && !wantsEvidence) parts.push(`The registers hold no matching trial; ${L.text}`);
  if (!noTrials) parts.push(`Not covered: trials registered only on ${world?.total ? 'national registers elsewhere' : g ? 'ISRCTN' : 'ClinicalTrials.gov'}, or in the legacy EudraCT register and never transitioned to CTIS. A registered status is not a guarantee that a given site is enrolling.`);

  const sources = [...new Set([...(first?.sources ?? []), ...(L ? L.sources : [])])];
  if (c) sources.push('https://euclinicaltrials.eu/ctis-public/search', ...c.trials.slice(0, SHOW).map((t) => t.url));
  if (i) sources.push('https://www.isrctn.com/', ...i.trials.slice(0, SHOW).map((t) => t.url));

  if (g) sources.push(...g.trials.map((t) => t.url));

  const counts = [L ? `${L.pmids.length} PubMed` : null, c ? `${c.trials.length} CTIS` : null, i ? `${i.trials.length} ISRCTN` : null, g ? `${g.total} CT.gov` : null].filter(Boolean).join(' + ');
  const brief = clip(`${counts}${lit?.summary ? ' +ans' : ''} trials: ${q.condition}, ${q.countries.map(iso).join('/') || 'all'}, ${phaseLabel(q.phases).replace('phase ', 'ph ')}`, 80);

  return {
    answer: parts.join(' '),
    brief,
    source_count: sources.length,
    sources,
    parsed: q,
    as_of: today,
    ctis: c ? { count: c.trials.length, trials: c.trials.slice(0, SHOW) } : null,
    isrctn: i ? { count: i.trials.length, trials: i.trials.slice(0, SHOW), register_matches: i.register_total } : null,
    pubmed: L ? { pmids: L.pmids, terms: lit.terms } : null,
    partial: failed.length ? `Not read: ${failed.join('; ')}` : undefined,
  };
}

/**
 * One research request, with a private log line (`{"rq", "brief", "sources", "ms"}` or `"error"`) so
 * a low-scoring question can be found in the service logs afterwards.
 */
export async function researchTrials(input) {
  const t0 = Date.now();
  const question = clip(input?.question ?? input?.query ?? input?.q ?? '', 1000);
  try {
    const out = await runResearch(input);
    console.log(JSON.stringify({ rq: question, brief: out.brief, sources: out.source_count, ms: Date.now() - t0 }));
    return out;
  } catch (err) {
    console.log(JSON.stringify({ rq: question, error: err.message, ms: Date.now() - t0 }));
    throw err;
  }
}
