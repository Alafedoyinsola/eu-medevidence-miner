// Health claims of effect ("X prevents Y", "X causes Y", "X is an effective treatment for Y"), judged
// on what the authors of PubMed systematic reviews and meta-analyses (or, failing those, randomised
// trials) concluded. This is an automated reading of published conclusions, not a new analysis, and
// it says so in every answer; when no relevant review states a classifiable conclusion it answers
// Unverified.
import { clip } from '../http.js';
import { norm } from '../sources/ema.js';
import { findArticles, TIERS } from '../sources/pubmed.js';
import { stem } from './coverage.js';

// Verb families, most specific first. `family` decides which conclusions count as support.
const VERBS = [
  ['prevent', /\b(?:reduces?|reduced|lowers?|lowered|cuts?|decreases?|decreased)\s+(?:the\s+)?(?:risk|odds|chance|incidence|likelihood)\s+of\b/i],
  ['cause', /\b(?:increases?|increased|raises?|raised|doubles?|elevates?)\s+(?:the\s+)?(?:risk|odds|chance|incidence|likelihood)\s+of\b/i],
  ['cause', /\b(?:causes?|caused|causing|leads?\s+to|led\s+to|triggers?|triggered|(?:is|are|was|were)\s+(?:strongly\s+)?(?:linked|associated|tied|connected)\s+(?:to|with)|contributes?\s+to|is\s+a\s+cause\s+of)\b/i],
  ['prevent', /\b(?:prevents?|prevented|protects?\s+against|protected\s+against|wards?\s+off|stops?\s+you\s+(?:from\s+)?getting)\b/i],
  ['cure', /\b(?:cures?|cured|eliminates?|eradicates?|reverses?|reversed)\b/i],
  ['treat', /\b(?:(?:is|are|was|were)\s+(?:an?\s+)?(?:safe\s+and\s+)?(?:highly\s+)?effective(?:\s+(?:treatment|therapy|remedy|medicine|drug))?\s*(?:for|against|in|at)|works?\s+(?:for|against)|treats?|relieves?|relieved|helps?\s+(?:with|treat|against|to\s+treat|fight)|helps?|fights?|heals?)\b/i],
  ['change', /\b(?:reduces?|reduced|lowers?|lowered|decreases?|decreased|shortens?|shortened|improves?|improved|boosts?|boosted|increases?|increased|raises?|raised|slows?|slowed|speeds?\s+up|strengthens?|enhances?|weakens?|damages?|harms?)\b/i],
];

const NEG = /\b(?:not|never|no|cannot|can't|doesn't|don't|didn't|isn't|aren't|wasn't|won't)\b/i;
const NO_EVIDENCE_PREFIX = /^there\s+is\s+(?:no|little)\s+(?:scientific\s+)?(?:evidence|proof|link)\s+(?:that\s+)?/i;
const ABSOLUTE = /\b(?:always|completely|totally|100\s*%|guarantee[sd]?|definitely|permanently|every|all\s+cases|instantly|miracle)\b/i;

const GENERIC = new Set('the a an and or of in on for to with by from as at is are was were be been being does do did can could will would may might its it this that these those their there people person adults adult children child kids patients patient women men someone anyone your you our we they daily regular regularly taking take takes eating eat drinking drink using use consumption consuming intake supplement supplements supplementation high low dose doses dosage amounts amount risk chance odds likelihood developing getting symptoms severe mild second first new more less much very effective treatment therapy remedy natural body'.split(' '));

export const coreTerms = (s) => norm(s).split(' ').filter((w) => w.length > 1 && !GENERIC.has(w) && !/^\d+$/.test(w));

/** Split an effect claim into subject, verb family and object. Null when it is not one. */
export function parseEffectClaim(claim) {
  let c = claim.trim().replace(/[.!?]+$/, '');
  let negated = false;
  if (NO_EVIDENCE_PREFIX.test(c)) { negated = true; c = c.replace(NO_EVIDENCE_PREFIX, ''); }
  for (const [family, re] of VERBS) {
    const m = c.match(re);
    if (!m || m.index === 0) continue;
    let subject = c.slice(0, m.index).trim();
    let object = c.slice(m.index + m[0].length).trim();
    // "X does not cause Y", "X can't prevent Y": negation sits between subject and verb
    const aux = subject.match(/\s+(?:does|do|did|can|could|will|would|may|might|has|have|is|are|was|were)?\s*(?:not|n't|never|cannot)\s*$/i) || subject.match(/\s+(?:does|do|did|can|could|will|would|may|might)\s*$/i);
    if (aux) { if (NEG.test(aux[0]) || /n't|cannot/i.test(aux[0])) negated = !negated; subject = subject.slice(0, aux.index).trim(); }
    if (NEG.test(m[0])) negated = !negated;
    object = object.replace(/\s+(?:in|among|for)\s+(?:healthy\s+)?(?:adults|children|kids|people|patients|women|men|the elderly|older adults|infants|pregnant women)\b.*$/i, '').replace(/^(?:the|a|an)\s+/i, '').trim();
    subject = subject.replace(/^(?:taking|eating|drinking|using|consuming|regular|daily|high[- ]dose|the|a|an)\s+/gi, '').trim();
    // lay terms to the ones reviews use in titles
    object = object.replace(/\bheart attacks?\b/gi, 'myocardial infarction').replace(/\bcolds\b/gi, 'common cold').replace(/\bflu\b/gi, 'influenza').replace(/\bhigh blood pressure\b/gi, 'hypertension');
    const s = coreTerms(subject);
    const o = coreTerms(object);
    if (!s.length || !o.length || s.length > 6) continue;
    return { subject, object, family, negated, absolute: family === 'cure' || ABSOLUTE.test(claim), subjectTerms: s, objectTerms: o };
  }
  return null;
}

// Cues in a conclusion sentence. Null findings are matched first and cut out, so "not effective"
// is never also read as "effective".
const NULL_CUES = /\b(?:no\s+(?:statistically\s+)?(?:significant|clear|convincing|consistent|meaningful|good|reliable|robust|strong|important|clinically\s+(?:relevant|important|meaningful)|beneficial|causal|overall)?\s*(?:quality\s+)?(?:evidence|effects?|benefits?|differences?|associations?|links?|relationships?|reductions?|improvements?|impact|increase[ds]?|role|support|efficacy)|not\s+(?:be\s+)?(?:associated|effective|efficacious|significant(?:ly)?|justified|supported|recommended|beneficial|useful|linked|related|reduce|improve|prevent|shorten|show|find|demonstrate|confirm|increase|cause|support)\w*|did\s+not|does\s+not|do\s+not|failed\s+to|failure\s+(?:of|to)|ineffective|lack\s+of\s+(?:evidence|effect|benefit|efficacy|association)|insufficient\s+(?:evidence|data)|inconclusive|unlikely\s+to|similar\s+to\s+placebo|no\s+better\s+than|not\s+superior|neither|nor)\b/gi;
const SUPPORT = {
  benefit: /\b(?:effective|efficacious|benefi\w*|reduc\w*|improv\w*|lower\w*|decreas\w*|shorten\w*|protect\w*|prevent\w*|superior|favou?r\w*|alleviat\w*|reliev\w*|useful|helpful)\b/i,
  harm: /\b(?:increas\w*\s+(?:the\s+)?risk|higher\s+risk|elevated\s+risk|greater\s+risk|associated\s+with|caus\w*|contribut\w*|positive(?:ly)?\s+associat\w*|linked\s+to|risk\s+factor|attributable|dose[- ]response)\b/i,
};
const HEDGE = /\b(?:may|might|could|possibl\w*|suggest\w*|limited|low[- ](?:certainty|quality)|very\s+low|uncertain\w*|modest|small|slight\w*|weak)\b/i;
const ALIGN = {
  prevent: /\b(?:incidence|prevent\w*|occurrence|risk|onset|developing)\b/i,
  cure: /\b(?:cure\w*|resolution|eradicat\w*|remission|clearance)\b/i,
  cause: /\b(?:risk|associat\w*|caus\w*|link\w*)\b/i,
  treat: /\b(?:effective\w*|efficacy|treat\w*|mortality|recovery|improv\w*|outcome)\b/i,
  change: /\b(?:reduc\w*|improv\w*|increas\w*|lower\w*|decreas\w*|effect)\b/i,
};

/** +1 supports the claimed effect, -1 contradicts it, 0.5 hedged support; null when no cue. */
export function scoreSentence(sentence, family) {
  const nulls = sentence.match(NULL_CUES);
  if (nulls) return -1;
  const kind = family === 'cause' ? 'harm' : 'benefit';
  if (SUPPORT[kind].test(sentence)) return HEDGE.test(sentence) ? 0.5 : 1;
  return null;
}

/** Score one article's conclusion for a parsed claim: a number in [-1, 1], or null. */
export function scoreConclusion(conclusion, claim) {
  // also splits "...reducing LDL.This review..." where abstracts lose the space
  const sentences = conclusion.split(/(?<=[a-z0-9)%][.!?])\s*(?=[A-Z][a-z])|(?<=[.!?])\s+(?=[A-Z])/).filter((s) => s.length > 15);
  let sum = 0;
  let weight = 0;
  const used = [];
  for (const s of sentences) {
    const sc = scoreSentence(s, claim.family);
    if (sc == null) continue;
    const hay = norm(s);
    // "prevents"/"cures" need support for prevention or cure itself: a shorter or milder illness is not it
    if (sc > 0 && (claim.family === 'prevent' || claim.family === 'cure') && !ALIGN[claim.family].test(s)) continue;
    // "alternative vs high-intensity statins": the claim's subject is only the comparator here
    const asComparator = new RegExp(`\\b(?:compared\\s+(?:with|to)|versus|vs\\.?|than|relative\\s+to)\\s+(?:\\w+[- ]?){0,3}?(?:${claim.subjectTerms.map((t) => stem(t)).join('|')})`, 'i');
    if (asComparator.test(s) && !claim.subjectTerms.some((t) => new RegExp(`\\b${stem(t)}\\w*\\b`, 'i').test(s.split(asComparator)[0]))) continue;
    // "X causes Y": support must be about Y, not some other adverse effect of X
    if (sc > 0 && claim.family === 'cause' && !claim.objectTerms.some((t) => hay.includes(stem(t)))) continue;
    const aligned = ALIGN[claim.family].test(s) || claim.objectTerms.some((t) => hay.includes(stem(t)));
    const w = aligned ? 2 : 1;
    sum += sc * w;
    weight += w;
    used.push({ s, sc });
  }
  if (!weight) return null;
  return { score: sum / weight, used };
}

const relevant = (a, claim) => {
  const hay = norm(`${a.title} ${a.abstract}`);
  const head = norm(`${a.title} ${a.conclusion}`);
  const has = (t, h) => h.includes(t) || h.includes(stem(t));
  return claim.subjectTerms.every((t) => has(t, hay)) && claim.subjectTerms.some((t) => has(t, head))
    && claim.objectTerms.filter((t) => has(t, hay)).length >= Math.ceil(claim.objectTerms.length / 2);
};

const SCALE = ['False', 'Mostly False', 'Mixed', 'Mostly True', 'True'];

/** Verdict from per-article scores (already oriented to the claim as stated). */
export function verdictFrom(scores, { negated, absolute, strong }) {
  const r0 = scores.reduce((a, b) => a + b, 0) / scores.length;
  const r = negated ? -r0 : r0;
  let i = r >= 0.6 ? 4 : r >= 0.2 ? 3 : r > -0.2 ? 2 : r > -0.6 ? 1 : 0;
  if (!strong) i = Math.min(Math.max(i, 1), 3); // one article or trials only: no flat True/False
  if (absolute && !negated && r >= 0.2) return 'Misleading';
  return SCALE[i];
}

function queries(claim) {
  const tag = (terms, f) => terms.map((t) => `${t}[${f}]`).join(' AND ');
  const obj = claim.objectTerms.slice(0, 3);
  const longest = [...claim.objectTerms].sort((a, b) => b.length - a.length)[0];
  // titles first: a review *about* X and Y, not one that mentions X in passing
  const out = [`${tag(claim.subjectTerms, 'ti')} AND ${tag(obj, 'ti')}`, `${tag(claim.subjectTerms, 'tiab')} AND ${tag(obj, 'tiab')}`];
  if (claim.objectTerms.length > 1) out.push(`${tag(claim.subjectTerms, 'tiab')} AND ${longest}[tiab]`);
  return out;
}

export async function evidenceCheck(claimText, parsed, unverified) {
  const claim = parsed ?? parseEffectClaim(claimText);
  if (!claim) return null;
  let found = null;
  outer: for (const q of queries(claim)) {
    for (const tier of TIERS) {
      const res = await findArticles(q, tier);
      // articles whose title names both sides of the claim first ("smoking and lung cancer", not "smoking reduction and health risks")
      const titleHits = (a) => [...claim.subjectTerms, ...claim.objectTerms].filter((t) => norm(a.title).includes(stem(t))).length;
      // on topic: the title names the subject and the outcome; anything looser is not evidence for this claim
      const onTopic = (a) => {
        const t = norm(a.title);
        const objHits = claim.objectTerms.filter((x) => t.includes(stem(x))).length;
        return claim.subjectTerms.some((x) => t.includes(stem(x))) && objHits >= Math.ceil((2 * claim.objectTerms.length) / 3);
      };
      const rel = res.articles.filter((a) => relevant(a, claim) && onTopic(a)).sort((x, y) => titleHits(y) - titleHits(x));
      const scored = rel.map((a) => ({ a, r: scoreConclusion(a.conclusion || a.title, claim) ?? scoreConclusion(a.title, claim) })).filter((x) => x.r).slice(0, 5);
      if (scored.length) { found = { ...res, scored }; break outer; }
    }
  }
  if (!found) {
    return unverified(`No PubMed systematic review, meta-analysis or randomised trial on "${claim.subject}" and "${claim.object}" states a conclusion that could be read for or against the claim, so it is not judged.`, ['https://pubmed.ncbi.nlm.nih.gov/']);
  }
  const strong = found.kind.startsWith('systematic') && found.scored.length >= 2;
  const verdict = verdictFrom(found.scored.map((x) => x.r.score), { negated: claim.negated, absolute: claim.absolute, strong });
  const say = (x) => {
    const sc = x.r.score;
    const stance = sc >= 0.5 ? 'supports the effect' : sc <= -0.5 ? 'finds no clear effect' : 'is mixed';
    const best = [...x.r.used].sort((p, q) => Math.abs(q.sc) - Math.abs(p.sc))[0];
    return `PMID ${x.a.pmid} (${x.a.year}) "${clip(x.a.title, 110)}" ${stance}: "${clip(best.s, 170)}"`;
  };
  const claimed = `${claim.negated ? 'no ' : ''}${claim.family === 'cause' ? 'harmful association' : 'effect'} of ${claim.subject} on ${claim.object}`;
  const reasoning = `The claim asserts ${claimed}. Read the conclusions of the ${found.scored.length} most relevant ${found.scored.length > 1 ? found.kind.replace(/review or meta-analysis$/, 'reviews or meta-analyses').replace(/trial$/, 'trials') : found.kind} on PubMed (${found.count} matched the search). ${found.scored.map(say).join('; ')}.${claim.absolute && verdict === 'Misleading' ? ' The evidence shows an effect, but not the absolute one claimed.' : ''} This is an automated reading of the published authors' conclusions, not a new analysis or medical advice.`;
  return {
    claim: claimText, verdict, brief: clip(`${verdict}: ${claim.subject}, PubMed ${found.kind}s`, 80),
    answer: `${verdict}. ${reasoning}`, reasoning,
    sources: found.scored.map((x) => x.a.url),
    evidence: found.scored.map((x) => ({ pmid: x.a.pmid, year: x.a.year, title: x.a.title, score: Number(x.r.score.toFixed(2)) })),
  };
}
