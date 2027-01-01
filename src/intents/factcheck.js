// FACT_CHECK_GENERAL:
//  - claims about a medicine's EU marketing authorisation, checked against EMA's register of
//    centrally authorised medicines (status, dates, holder, orphan/conditional/biosimilar flags, indication);
//  - claims about FDA approval, checked against Drugs@FDA and the FDA label (fdacheck.js);
//  - whether a US label carries a boxed warning, read off that label (labelcheck.js);
//  - health-effect claims ("X prevents Y"), judged on PubMed review conclusions (evidence.js);
//  - claims about a protein's UniProt record (uniprotcheck.js);
//  - claims comparing dated earthquakes, on the USGS catalogue (quakecheck.js);
//  - claims that a national figure rose, fell or had a stated value, on World Bank data (statcheck.js);
//  - claims on a figure in a US-listed company's accounts, read from its SEC filing (companycheck.js);
//  - any other claim, judged on Wikipedia's misconception lists and articles (general.js);
//  - a claim none of these settles, read by a language model over the fetched evidence, when one is
//    configured (llmverdict.js).
// Anything else is answered "Unverified", never guessed.
import { clip, InputError } from '../http.js';
import { emaTable, findMedicines, medicineVocabulary, norm } from '../sources/ema.js';
import { evidenceCheck, parseEffectClaim } from './evidence.js';
import { FDA_CLAIM, fdaCheck } from './fdacheck.js';
import { BOXED_CLAIM, boxedCheck, LABEL_REQUEST, labelCheck } from './labelcheck.js';
import { PUBCHEM_REQUEST, pubchemCheck } from './pubchemcheck.js';
import { UNIPROT_REQUEST, uniprotCheck } from './uniprotcheck.js';
import { QUAKE_CLAIM, quakeCheck } from './quakecheck.js';
import { RECALL_REQUEST, recallCheck } from './recallcheck.js';
import { describeRanking, fifaQuestion, fifaRankings } from './fifaranking.js';
import { statCheck } from './statcheck.js';
import { companyCheck } from './companycheck.js';
import { generalCheck } from './general.js';
import { citationCheck } from './citation.js';
import { rfcCheck } from './rfc.js';
import { holderCheck } from './holdercheck.js';
import { compared, llmRewrite, llmVerdict } from './llmverdict.js';
import { llmEnabled, llmModel } from '../sources/llm.js';

const REGULATORY = /\b(authori[sz]\w*|approv\w*|licen[sc]\w*|ema|marketing|market|withdrawn|refused|rejected|orphan|biosimilars?|generics?|conditional\w*|suspended|additional monitoring|black triangle|exceptional circumstances|register\w*)\b/i;

const NEG = /\b(not|never|no longer|isn't|is not|hasn't|has not|wasn't|was not|aren't|are not|without)\b/i;

// Each assertion: how to spot it in the claim, and how to test it on the best EMA record.
const ASSERTIONS = [
  { key: 'withdrawn', re: /\b(withdrawn|no longer authori[sz]ed|pulled|taken off the market|lapsed|expired|revoked)\b/i,
    test: (ms) => ms.some((m) => /withdrawn|revoked|lapsed|expired/i.test(m.status) && m.status !== 'Application withdrawn'),
    say: (ms) => ms.map((m) => `${m.name}: ${m.status}${m.withdrawn_or_lapsed_on ? ` (${m.withdrawn_or_lapsed_on})` : ''}`).join('; ') },
  { key: 'suspended', re: /\bsuspended\b/i, test: (ms) => ms.some((m) => m.status === 'Suspended'), say: (ms) => ms.map((m) => `${m.name}: ${m.status}`).join('; ') },
  { key: 'refused', re: /\b(refused|rejected|denied)\b/i, test: (ms) => ms.some((m) => m.status === 'Refused' || m.refused_on), say: (ms) => ms.map((m) => `${m.name}: ${m.status}${m.refused_on ? `, refused ${m.refused_on}` : ''}`).join('; ') },
  { key: 'orphan', re: /\borphans?\b/i, test: (ms) => ms.some((m) => m.flags.orphan), say: (ms) => ms.map((m) => `${m.name} orphan medicine: ${m.flags.orphan ? 'yes' : 'no'}`).join('; ') },
  { key: 'conditional', re: /\bconditional(ly)?\b/i, test: (ms) => ms.some((m) => m.flags.conditional), say: (ms) => ms.map((m) => `${m.name} conditional approval: ${m.flags.conditional ? 'yes' : 'no'}`).join('; ') },
  { key: 'biosimilar', re: /\bbiosimilars?\b/i, test: (ms) => ms.some((m) => m.flags.biosimilar), say: (ms) => ms.map((m) => `${m.name} biosimilar: ${m.flags.biosimilar ? 'yes' : 'no'}`).join('; ') },
  { key: 'generic', re: /\bgenerics?\b/i, test: (ms) => ms.some((m) => m.flags.generic), say: (ms) => ms.map((m) => `${m.name} generic: ${m.flags.generic ? 'yes' : 'no'}`).join('; ') },
  { key: 'monitoring', re: /\b(additional monitoring|black triangle)\b/i, test: (ms) => ms.some((m) => m.flags.additional_monitoring), say: (ms) => ms.map((m) => `${m.name} additional monitoring: ${m.flags.additional_monitoring ? 'yes' : 'no'}`).join('; ') },
  { key: 'exceptional', re: /\bexceptional circumstances\b/i, test: (ms) => ms.some((m) => m.flags.exceptional_circumstances), say: (ms) => ms.map((m) => `${m.name} exceptional circumstances: ${m.flags.exceptional_circumstances ? 'yes' : 'no'}`).join('; ') },
  { key: 'authorised', re: /\b(authori[sz]ed|approved|licen[sc]ed|available|on the market|marketed|cleared)\b/i,
    test: (ms) => ms.some((m) => m.status === 'Authorised'),
    say: (ms) => ms.map((m) => `${m.name}: ${m.status}${m.authorised_on ? `, authorised ${m.authorised_on}` : ''}`).join('; ') },
];

const STOPWORDS = new Set('the a an and or of in for to with by from adults adult patients patient people treatment treat treating therapy use used indicated indication eu europe european union ema'.split(' '));

/** Does the authorised indication cover what the claim says the medicine is for? */
export function indicationCheck(claim, med) {
  const m = claim.match(/\b(?:for|to treat|in the treatment of|treating|against|indicated (?:for|in))\s+(.+?)(?:\s+(?:in|by|since|from|across)\s+(?:the\s+)?(?:eu|europe|european|ema|\d{4})\b|[.;]|$)/i);
  if (!m) return null;
  const terms = norm(m[1]).split(' ').filter((w) => w.length > 2 && !STOPWORDS.has(w));
  // "the licence for Zeydovio": the medicine itself, not what it is used for
  const own = norm(`${med.name} ${med.inn} ${med.active_substance}`).split(' ');
  if (!terms.length || own.includes(terms[0])) return null;
  const ind = norm(`${med.indication_summary} ${med.therapeutic_area}`);
  const stem = (w) => w.replace(/(es|s|ity|ic|al)$/, '');
  const hit = terms.filter((t) => ind.includes(t) || ind.includes(stem(t)));
  return { phrase: m[1].trim(), terms, hit, covered: hit.length / terms.length >= 0.75, partial: hit.length > 0 };
}

async function findMedicineIn(claim) {
  const vocab = await medicineVocabulary();
  const words = norm(claim).split(' ');
  let best = null;
  for (let n = 4; n >= 1 && !best; n--) {
    for (let i = 0; i + n <= words.length; i++) {
      const k = words.slice(i, i + n).join(' ');
      if (vocab.has(k) && (!best || k.length > best.length)) best = k;
    }
  }
  return best ? vocab.get(best) : null;
}

// only field names between the verb and the end: any product name, number or value makes it a real check
export const UNNAMED_LABEL = /^(?:please\s+)?(?:confirm|verify|check|validate)\s+(?:the\s+)?(?:(?:US|U\.S\.)\s+)?FDA(?:[- ]approved)?\s+(?:drug\s+)?label(?:'s|ing)?\s+(?:(?:the|and|generic|brand|name|route|of|administration|labell?er|manufacturer|effective|date|primary|labell?ed|indications?|active|ingredients?|dosage|form|strength|boxed|warnings?|set|id)[\s,.;]*)+$/i;

async function rulesCheck(input) {
  const claim = String(input.claim ?? input.query ?? '').trim();
  if (!claim) throw new InputError('claim is required');
  if (claim.length > 600) throw new InputError('claim is longer than 600 characters');
  const unverified = (reasoning, sources = []) => ({ claim, verdict: 'Unverified', brief: 'Unverified', answer: `Unverified. ${reasoning}`, reasoning, sources });

  // "confirm the US FDA label generic name, route ... and indication" with no medicine named
  if (UNNAMED_LABEL.test(claim)) {
    return { ...unverified('This request asks to confirm fields of a US FDA label (such as generic name, route of administration, labeler, effective date and indication) but names no medicine, NDC or label set ID, and gives no values to compare. No FDA label can be identified from it, so nothing is confirmed or refuted. Name the product or its set ID to have each field checked against the label itself on DailyMed or openFDA.', ['https://dailymed.nlm.nih.gov/dailymed/', 'https://open.fda.gov/apis/drug/label/']), noRewrite: true };
  }
  // a citation (title with a DOI or PMID): each part compared with the paper's own record
  const cit = (await rfcCheck(claim).catch(() => null)) ?? await citationCheck(claim).catch(() => null);
  if (cit) return cit;
  const euWords = /\b(eu|europe|european|ema)\b/i.test(claim);
  // a compound's formula, molar mass, CAS number: answered from its PubChem record
  if (PUBCHEM_REQUEST.test(claim)) {
    const p = await pubchemCheck(claim).catch(() => null);
    if (p) return p;
  }
  // a protein's UniProt entry: answered from the entry, never from a medicine that shares a word with it
  if (UNIPROT_REQUEST.test(claim)) {
    const u = await uniprotCheck(claim).catch(() => null);
    if (u) return u;
    return generalCheck(claim, unverified);
  }
  // 'verify FDA enforcement record D-0196-2027': answered from the recall record itself
  if (RECALL_REQUEST.test(claim)) {
    const r = await recallCheck(claim).catch(() => null);
    if (r) return r;
  }
  // dated earthquakes: compared on the USGS catalogue's own figures
  if (QUAKE_CLAIM.test(claim)) {
    const e = await quakeCheck(claim).catch(() => null);
    if (e) return e;
  }
  // a figure in a US-listed company's accounts: read from its own filing
  const firm = await companyCheck(claim).catch((e) => { console.error(`company filing not read: ${e.message}`); return null; });
  if (firm) return firm;
  // a national figure that rose or fell between two years: compared on the World Bank's series
  const stat = await statCheck(claim).catch(() => null);
  if (stat) return stat;
  // a claim on the current FIFA ranking: the model judges it on the table itself
  const fifa = fifaQuestion(claim);
  if (fifa) {
    const t = await fifaRankings(fifa.sex).catch(() => null);
    if (t && (!fifa.year || fifa.year === t.year)) return unverified(describeRanking(t, claim), [t.official, t.page]);
  }
  // 'does the label for X carry a boxed warning': read off the label, by its set id when one is given
  if (BOXED_CLAIM.test(claim) && !euWords) {
    const b = await boxedCheck(claim).catch(() => null);
    if (b) return b;
  }
  // 'verify the FDA label for X': answered from the label itself
  if (LABEL_REQUEST.test(claim) && !euWords) {
    const l = await labelCheck(claim, extraFields(input));
    if (l) return l;
  }
  if (FDA_CLAIM.test(claim) && !euWords) return fdaCheck(claim, unverified);
  if (/\b(health canada|mhra|tga|pmda|nmpa)\b/i.test(claim) && !euWords) {
    return unverified('This checker covers the EMA (EU) and FDA (US) registers and published trial evidence. The claim is about another regulator, so it is not judged here.');
  }
  // "X prevents Y", "X causes Y": an effect claim, judged on published reviews, unless it is about
  // a regulatory decision (then the EMA register below is the source)
  const effect = parseEffectClaim(claim);
  // published reviews first; a health claim with no on-topic review may still be a listed misconception
  const effectThenGeneral = async () => {
    // PubMed unreadable (throttled, down): fall through to Wikipedia rather than fail the request
    const r = await evidenceCheck(claim, effect, unverified).catch((err) => {
      if (err?.source || err?.upstream) return null;
      throw err;
    });
    return !r || r.verdict === 'Unverified' ? generalCheck(claim, unverified) : r;
  };
  if (effect && !REGULATORY.test(claim)) return effectThenGeneral();

  const name = await findMedicineIn(claim);
  if (!name) {
    if (effect) return effectThenGeneral();
    // not about a medicine or a health effect: a general claim, judged on Wikipedia
    return generalCheck(claim, unverified);
  }
  let { matches, by, timestamp } = await findMedicines(name);
  if (!matches.length) return unverified(`"${name}" could not be matched to an EMA record.`);
  // "Humira biosimilars", "generics of Glivec": the claim is about other products of the brand's substance
  const copiesOf = by === 'brand' && /\b(biosimilars|generics|biosimilar (?:of|to|for)|generic (?:of|version))\b/i.test(claim);
  if (copiesOf && (matches[0].inn || matches[0].active_substance)) {
    const sub = await findMedicines(matches[0].inn || matches[0].active_substance);
    if (sub.matches.length) {
      matches = sub.matches;
      timestamp = sub.timestamp;
      by = `${name}'s active substance`;
    }
  }

  const negated = NEG.test(claim);
  const results = [];
  for (const a of ASSERTIONS) {
    if (!a.re.test(claim)) continue;
    // "authorised" is implied by most flag claims; test it on its own only when nothing more specific matched
    if (a.key === 'authorised' && results.length) continue;
    const actual = a.test(matches);
    results.push({ key: a.key, claimed: !negated, actual, ok: actual === !negated, detail: a.say(matches.slice(0, 4)) });
  }

  // which company holds the authorisation
  const { rows } = await emaTable();
  const holder = holderCheck(claim, matches, [...new Set(rows.map((r) => r.marketing_authorisation_developer_applicant_holder).filter(Boolean))]);
  if (holder) {
    const plain = results.findIndex((r) => r.key === 'authorised');
    if (plain >= 0) results.splice(plain, 1);
    // naming the holder is the claim: without a company to compare, no other field may settle it
    if (!holder.settled) return unverified(`The claim is about who holds the authorisation of ${name}${holder.company ? `, and names ${holder.company}` : ''}. EMA's register gives the ${holder.detail}. That does not settle the claim as worded.`, matches.slice(0, 2).map((m) => m.url));
    results.push({ key: 'holder', claimed: !negated, actual: holder.actual, ok: holder.actual === !negated, detail: holder.detail });
  }

  const authorised = matches.filter((m) => m.status === 'Authorised');
  const ind = authorised.length ? indicationCheck(claim, authorised[0]) : null;
  if (ind) {
    const anyCover = authorised.map((m) => indicationCheck(claim, m)).filter(Boolean);
    const covered = anyCover.some((x) => x.covered);
    const partial = anyCover.some((x) => x.partial);
    results.push({ key: 'indication', claimed: !negated, actual: covered, partialOnly: !covered && partial, ok: covered === !negated, detail: `authorised indication${authorised.length > 1 ? 's' : ''}: ${authorised.slice(0, 3).map((m) => `${m.name}: "${clip(m.indication_summary, 260)}"`).join(' | ')}` });
  }

  // "authorised for X": being authorised is the precondition, the indication is the claim
  const auth = results.findIndex((r) => r.key === 'authorised');
  if (ind && auth >= 0 && results[auth].ok) results.splice(auth, 1);

  const yearM = claim.match(/\b(?:since|in|from)\s+((?:19|20)\d{2})\b/);
  if (yearM && authorised.length) {
    const years = matches.map((m) => m.authorised_on?.slice(0, 4)).filter(Boolean);
    const y = yearM[1];
    const ok = /since|from/i.test(yearM[0]) ? years.some((x) => x <= y) : years.includes(y);
    results.push({ key: 'year', claimed: true, actual: ok, ok, detail: `EU authorisation date${years.length > 1 ? 's' : ''}: ${matches.filter((m) => m.authorised_on).slice(0, 4).map((m) => `${m.name} ${m.authorised_on}`).join(', ')}` });
  }

  const sources = [...new Set(matches.slice(0, 4).map((m) => m.url))];
  if (!results.length && effect) return evidenceCheck(claim, effect, unverified);
  if (!results.length) return unverified(`The claim names ${name}, but says nothing this register records (authorisation status, withdrawal, refusal, orphan, conditional, biosimilar, generic or additional-monitoring status, authorisation year, or authorised indication). Record: ${matches.slice(0, 3).map((m) => `${m.name} ${m.status}${m.holder ? `, holder ${m.holder}` : ''}`).join('; ')}.`, sources);

  const okCount = results.filter((r) => r.ok).length;
  let verdict;
  if (okCount === results.length) verdict = results.some((r) => r.key === 'indication' && r.partialOnly) ? 'Mostly True' : 'True';
  else if (okCount === 0) verdict = results.every((r) => r.partialOnly) ? 'Mostly False' : 'False';
  // all that fails is how the indication is worded, and that is close
  else verdict = results.every((r) => r.ok || r.partialOnly) ? 'Mostly True' : 'Mixed';

  const lines = results.map((r) => `${r.ok ? 'Holds' : r.partialOnly ? 'Holds in part' : 'Does not hold'}: ${r.key}${r.key === 'indication' ? ` ("${ind.phrase}")` : ''} - ${r.detail}.`);
  const reasoning = `Checked against EMA's register of centrally authorised medicines (data as of ${timestamp ?? 'today'}), matching "${name}" by ${by}. ${lines.join(' ')}${by === 'substance' && matches.length > 1 ? ` ${matches.length} EU products contain this substance; the claim holds if any of them matches.` : ''} Nationally authorised products are not covered.`;
  return { claim, verdict, brief: clip(`${verdict}: ${name}, EMA register`, 80), answer: `${verdict}. ${reasoning}`, reasoning, sources, medicine: name, checks: results };
}

/**
 * Rule-based checks first: they are exact and quote their record. A claim they leave Unverified goes
 * to the language model with the evidence fetched here, when a model is configured. A model that
 * fails or cannot decide leaves the rule-based answer in place.
 */
/** Fields sent with the request other than the claim itself, as short strings. */
export function extraFields(input) {
  const used = input?.claim != null ? 'claim' : 'query';
  return Object.fromEntries(Object.entries(input ?? {})
    .filter(([k, v]) => k !== used && v != null && v !== '')
    .slice(0, 8)
    .map(([k, v]) => [clip(k, 40), clip(typeof v === 'object' ? JSON.stringify(v) : v, 200)]));
}

export async function factCheck(input) {
  const t0 = Date.now();
  const fields = extraFields(input);
  // names only for anything that looks like a credential
  const extra = Object.keys(fields).length
    ? Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, /key|token|secret|auth|pass|sig/i.test(k) ? '[hidden]' : v]))
    : undefined;
  const out = await decide(input).catch((err) => {
    console.log(JSON.stringify({ fc: clip(input?.claim ?? input?.query ?? '', 1000), extra, error: err.message, ms: Date.now() - t0 }));
    throw err;
  });
  // one line per claim in the host's private log: what was asked, what was answered, by which path
  console.log(JSON.stringify({ fc: clip(out.result.claim, 1000), verdict: out.result.verdict, by: out.by, extra, ms: Date.now() - t0 }));
  return out.result;
}

/** A verdict from one Wikipedia sentence that shares the claim's words: too thin for a comparison, or when only most words agree. */
export const isThin = (r) => r.verdict !== 'Unverified' && (r.sources ?? []).length > 0 && r.sources.every((u) => /en\.wikipedia\.org/.test(u)) && !/common misconceptions/i.test(`${r.brief} ${r.reasoning}`)
  && (/^Mostly /.test(r.verdict) || compared(r.claim).length > 0 || offSubject(r));
/** "False" because a sentence in some article has other names than the claim, when that article is not on a thing the claim names. */
function offSubject(r) {
  const title = r.verdict === 'False' && String(r.reasoning).match(/"([^"]+)" gives .{1,120}? where the claim has /)?.[1];
  const plain = (s) => ` ${s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
  return Boolean(title) && !plain(r.claim).includes(plain(title.replace(/\s*\(.*\)$/, '')));
}

async function decide(input) {
  const { noRewrite, ...r } = await rulesCheck(input);
  // a label answer lists the label's own fields; rewording would only lose them
  if (!llmEnabled() || noRewrite) return { result: r, by: noRewrite ? (noRewrite === true ? 'label' : noRewrite) : 'rules' };
  if (isThin(r)) {
    const m = await llmVerdict(r.claim, null).catch((err) => { console.error('LLM verdict failed:', err.message); return null; });
    if (m && m.verdict !== 'Unverified') return { result: { claim: r.claim, verdict: m.verdict, brief: clip(`${m.verdict}: ${m.reasoning}`, 80), answer: `${m.verdict}. ${m.reasoning}`, reasoning: m.reasoning, sources: m.sources }, by: 'model' };
  }
  if (r.verdict !== 'Unverified') {
    // keep the rule verdict and its sources; have the model state it plainly, correct fact first
    if (/could not be read/i.test(r.reasoning)) return { result: r, by: 'rules' };
    const text = await llmRewrite(r.claim, r).catch((err) => {
      console.error('LLM rewrite failed:', err.message);
      return null;
    });
    if (!text) return { result: r, by: 'rules' };
    const reasoning = `${text} Verdict from this service's own check of the source; wording by a language model (${llmModel()}).`;
    return { result: { ...r, brief: clip(`${r.verdict}: ${text}`, 80), answer: `${r.verdict}. ${reasoning}`, reasoning }, by: 'rules+rewrite' };
  }
  const m = await llmVerdict(r.claim, r).catch((err) => {
    console.error('LLM verdict failed:', err.message);
    return null;
  });
  if (!m || m.verdict === 'Unverified') return { result: r, by: m ? 'model-unverified' : 'rules' };
  return { result: { claim: r.claim, verdict: m.verdict, brief: clip(`${m.verdict}: ${m.reasoning}`, 80), answer: `${m.verdict}. ${m.reasoning}`, reasoning: m.reasoning, sources: m.sources }, by: 'model' };
}
