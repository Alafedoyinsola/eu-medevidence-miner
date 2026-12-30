// Published evidence for a research question: PubMed systematic reviews / meta-analyses, then
// randomised trials, each cited by PMID with its authors' own conclusion. Used when a question asks
// what the evidence shows (not which trials are registered), and when the trial registers find nothing.
import { ownUnits } from '../units.js';
import { clip } from '../http.js';
import { mostCited } from '../sources/europepmc.js';
import { articlesFor, COHORT_TIER, EARLY_TIER, findArticles, REVIEW_TIER, STUDY_TIER, TIERS } from '../sources/pubmed.js';

// instructions and lead-ins that say how to answer, not what about
const FIGURE = '(?:(?:statistical\\s+)?effect\\s+(?:sizes?|estimates?)|(?:9\\d\\s*%\\s*)?(?:CIs?|confidence\\s+intervals?)|(?:odds|hazard|risk)\\s+ratios?|relative\\s+risks?|p[- ]values?|(?:statistical|confidence)\\s+bounds?)';
const INSTRUCTIONS = [
  // "Support your answer with identifiers (DOI, PMID) and say how designs and findings differ."
  /\b(?:please\s+)?(?:support|back(?:\s+up)?|justify)\s+(?:your|the|each|every)\s+(?:answers?|claims?|conclusions?|statements?)\s+(?:with|by|using)\b[^.?!]*[.?!]?/gi,
  /\b(?:did|do|does)\s+(?:the\s+)?(?:observational|randomi[sz]ed|cohort)\s+(?:and|versus|vs\.?)\s+(?:the\s+)?(?:observational|randomi[sz]ed|cohort)\s+(?:evidence|studies|trials|data|findings|results)\s+(?:agree|disagree|differ|conflict)\s+(?:on|about|over|regarding|for)\s+/gi,
  // "Report the statistical effect size and 95% CI for X", "State the statistical bounds clearly."
  new RegExp(`\\b(?:please\\s+)?(?:report|state|give|provide|quote|find|list|include|what\\s+(?:is|are|was|were))\\s+(?:the\\s+)?(?:exact\\s+|reported\\s+|pooled\\s+)*${FIGURE}(?:\\s*(?:,|and|with|or|\\()+\\s*(?:the\\s+|its\\s+|their\\s+)?${FIGURE}\\)?)*\\s+(?:for|of|on|from|in)\\s+(?:the\\s+)?`, 'gi'),
  new RegExp(`(?:,?\\s*\\band\\s+)?\\b(?:please\\s+)?(?:report|state|give|provide|quote|include)\\s+(?:the\\s+)?(?:exact\\s+)?${FIGURE}(?:\\s*(?:,|and|with)+\\s*(?:the\\s+)?${FIGURE})*(?:\\s+(?:clearly|explicitly|exactly|precisely))?\\s*(?=[.?!]|$)[.?!]?`, 'gi'),
  /(?:,?\s*\band\s+)?\b(?:please\s+)?(?:include|cite|give|list|provide|state|report)\s+(?:the\s+|a\s+|its\s+)?(?:supporting|source|relevant|corresponding|primary|exact)\s+(?:study\s+|paper\s+|article\s+|source\s+)?(?:identifiers?|pmids?|dois?|references?|citations?|sources?|papers?|stud(?:y|ies))\b[^.?!]*[.?!]?/gi,
  /\b(?:looking\s+(?:at|across)|across|in|from|using)\s+(?:the\s+)?(?:published|peer[- ]reviewed)(?:[\s,]+(?:and|published|peer[- ]reviewed|scientific|medical))*\s+(?:studies|research|literature|papers?|articles?|evidence)\b,?/gi,
  /\bwhat\s+(?:are|were|is)\s+the\s+(?:quantitative\s+|main\s+|key\s+|reported\s+|numerical\s+)*(?:results?|findings?|estimates?|effect\s+sizes?)\s+(?:on|of|for|about|regarding|from)\s+/gi,
  /\b(?:cohort|observational|longitudinal|prospective|epidemiologic(?:al)?)\s+(?:associations?|studies|study|evidence|data)\s+(?:between|of|on|linking)\s+/gi,
  /\b(?:please\s+)?(?:include|cite|give|list|provide|add|mention)\s+(?:the\s+|all\s+|any\s+)?(?:study|trial|article|paper|source)?\s*(?:identifiers?|ids?|pmids?|dois?|references?|citations?|sources?)\b[^.?!]*[.?!]?/gi,
  /\b(?:please\s+)?keep\s+it\s+[^.?!]*[.?!]?/gi,
  /\b(?:please\s+)?(?:be\s+(?:brief|concise)|answer\s+(?:briefly|in\s+[^.?!]*))[^.?!]*[.?!]?/gi,
  /\bwhat\s+is\s+the\s+(?:current\s+)?(?:best\s+)?(?:evidence(?:[- ]based)?\s+)?(?:answer|evidence|consensus|verdict|conclusion)\s+(?:regarding|on|about|for|as\s+to)\s+(?:whether\s+)?/gi,
  /\b(?:is\s+there|what)\s+(?:any\s+|good\s+|strong\s+)?(?:evidence|proof|research)\s+(?:that|whether|on|for|about|regarding)\s+/gi,
  /\bwhat\s+(?:do|does|did)\s+(?:the\s+)?(?:randomi[sz]ed\s+|controlled\s+|clinical\s+|published\s+|recent\s+)*(?:trials?|studies|study|meta-?analys[ie]s|systematic\s+reviews?|reviews?|data|research|literature|evidence)\s+(?:show|say|find|found|suggest|conclude|tell\s+us)\s+(?:about|on|regarding|as\s+to)?\s*(?:whether\s+)?/gi,
  /\bwhat\s+does\s+the\s+(?:evidence|research|literature)\s+(?:say|show)\s+(?:about|on|regarding)\s+(?:whether\s+)?/gi,
  /\b(?:according\s+to|based\s+on)\s+(?:the\s+)?(?:evidence|research|literature|studies|trials)\b,?/gi,
];

const STOP = new Set(('a an the and or but of in on at to for from by with as into than that this these those it its is are was were be been being do does did has have had ' +
  'will would can could may might should whether what which who how why when where there any some all most more less very compared versus vs ' +
  'over under above aged years year old ' +
  'evidence evidence-based answer study studies trial trials research data effect effects effective efficacy efficacious ' +
  'reduce reduces reduced reducing lower lowers lowered decrease decreases increase increases improve improves improved prevent prevents cause causes ' +
  'association associations associated between incident quantitative results result cohort published peer-reviewed cite source link linked ' +
  'scientific literature indicate indicates indicated current currently consensus regarding concerning latest recent newest findings finding found say says said known about please provide provided giving ' +
  'your their our without citation citations sources relevant according primary proposed mechanism mechanisms managing treating preventing summarize summarise summary state overall available ' +
  'risk rate rates main conclusion people patients adults randomized randomised controlled show shows showed suggest suggests').split(' '));

/** The question with answering instructions removed. */
export function topicOf(question) {
  // trials of "tight" control are published as "intensive" control
  let q = ` ${question} `.replace(/\b(?:tight(?:er|ly)?|strict(?:er|ly)?|aggressive)\s+(?=(?:blood[- ]pressure|bp|gly[ca]+emic|glucose|blood[- ](?:sugar|glucose))\b)/gi, 'intensive ');
  for (const re of INSTRUCTIONS) q = q.replace(re, ' ');
  return q.replace(/\s+/g, ' ').trim();
}

/**
 * What a question on overall health effects is about: "green tea" in "What are the health benefits of
 * drinking green tea?". Null when it names one outcome or group ("... for weight loss"), which needs its own studies.
 */
export function broadHealthSubject(question) {
  const m = String(question).replace(/[?!.]+\s*$/, '').match(/\b(?:(?:health|medical|proven|main|potential|possible|known|long-term)\s+)*(benefits?|harms?|dangers?|risks?|health\s+(?:effects?|impacts?))(?:\s+(?:and|or)\s+(?:benefits?|harms?|dangers?|risks?|side effects))?\s+(?:of|from)\s+(.+)$/i);
  if (!m) return null;
  const s = m[2].replace(/\s+(?:every day|each day|daily|regularly|(?:to|for|on)\s+(?:your |our |the |human )?(?:health|body|humans?|people|adults?))$/i, '')
    .replace(/^(?:(?:regularly|daily|moderate|regular|drinking|eating|taking|consuming|using|having|doing|practi[cs]ing|getting|the|a|an|consumption of|use of|intake of)\s+)+/i, '').trim();
  return s.length > 2 && s.split(/\s+/).length <= 4 && !/\b(?:for|on|in|during|after|among|with|versus|vs|and|or|to|by)\b/i.test(s) ? s : null;
}

/**
 * The long name that a bracketed abbreviation stands for: "mindfulness-based stress reduction (MBSR)".
 * Its words are one search term together, not several.
 */
export function longName(question) {
  const m = String(question).match(/((?:[\p{L}\d]+[\s-]+){1,7}[\p{L}\d]+)\s*\(([A-Z][A-Za-z]{2,7})\)/u);
  if (!m) return null;
  const abbr = m[2].toLowerCase().replace(/s$/, '');
  const parts = [...m[1].matchAll(/[\p{L}\d]+/gu)];
  for (let i = parts.length - 2; i >= 0; i--) {
    if (parts.slice(i).map((p) => p[0][0].toLowerCase()).join('') === abbr) return { name: m[1].slice(parts[i].index).toLowerCase(), abbr: m[2].toLowerCase() };
  }
  return null;
}

/** PubMed search words for a question, most specific first. */
export function evidenceTerms(question) {
  const long = longName(question);
  if (long) {
    const rest = evidenceTerms(question.replace(new RegExp(long.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), ' ').replace(/\([A-Z][A-Za-z]{2,7}\)/, ' '));
    return [long.name, ...rest.filter((w) => w !== long.abbr)];
  }
  const t = topicOf(question).toLowerCase()
    .replace(/\b(vitamin|omega|type|covid|hpv|stage|grade|class)[\s-]+([a-z]?\d{0,2}[a-z]?)\b/g, '$1-$2')
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ');
  return t.split(/\s+/)
    .map((w) => w.replace(/^-+|-+$/g, ''))
    .filter((w) => (w.length > 2 || /-/.test(w)) && !STOP.has(w) && !/^\d+$/.test(w))
    .map((w) => (/^(vitamin|omega|type|covid|hpv|stage|grade|class)-/.test(w) ? w.replace('-', ' ') : w));
}

/** Does the question ask what the evidence shows, rather than which trials are registered? */
export const asksForEvidence = (q) =>
  /\b(?:evidence|meta-?analys[ie]s|systematic\s+reviews?|cochrane|efficac\w*|effective(?:ness)?|reduc\w+|prevent\w*|improv\w+|treat\w*|caus\w+|lower\w*|increas\w+|protect\w*|shorten\w*|risks?|safe(?:ty)?|side\s+effects?|vaccin\w+|therap\w+|supplement\w*|mortality|incidence|associat\w+|cohorts?|case-control|observational|peer[- ]reviewed|published|literature|outcomes?\s+of|benefits?|harms?)\b/i.test(q)
  && !/\b(?:recruiting|registered|enrolling|sites?\s+in|which\s+(?:trials|studies)\s+are)\b/i.test(q);

/** Does the question ask for a study's own numbers or its identifiers ("effect size and 95% CI ... cite the PMID")? */
export const asksForFigures = (q) => /\b(?:effect\s+(?:sizes?|estimates?)|confidence\s+intervals?|(?:odds|hazard|risk)\s+ratios?|relative\s+risks?|pmids?)\b|\b9\d\s*%\s*CIs?\b/i.test(q);

/** Is the question about an association seen in people followed over time, not a treatment's effect? */
export const asksForCohorts = (q) => /\b(?:cohorts?|case-control|observational|longitudinal|associat\w+|risk factors?|incident|hazard ratios?|epidemiolog\w+)\b/i.test(q);

// words that place a question in health, so that PubMed and the trial registers are the place to look
const HEALTH = /\b(?:health\w*|medic\w*|clinic\w*|patients?|diseases?|disorders?|syndromes?|symptoms?|infect\w*|virus\w*|bacteri\w*|antibiotic\w*|vaccin\w*|immun\w*|cancers?|tumou?rs?|carcinoma|lymphoma|melanoma|leuk\w*|diabet\w*|insulin|obes\w*|weight loss|diet\w*|nutrition\w*|fasting|vitamins?|supplement\w*|probiotic\w*|drugs?|dos(?:e|es|age)|placebo|therap\w*|surg\w*|hospital\w*|nurs(?:e|es|ing)|doctors?|physician\w*|mortality|surviv\w*|pregnan\w*|infants?|births?|heart|cardi\w*|coronary|strokes?|blood|hypertension|cholesterol|statins?|kidney|renal|liver|hepat\w*|lungs?|pulmonary|respiratory|asthma|copd|brain|neuro\w*|cognit\w*|dementia|alzheimer\w*|parkinson\w*|epilep\w*|depress(?:ion|ive)|anxiety|psych\w*|schizo\w*|autis\w*|adhd|sleep|insomnia|pain|migraine\w*|bones?|fractures?|skin|eczema|allerg\w*|gut|bowel|crohn\w*|coeliac|celiac|hiv|aids|covid\w*|sars\w*|influenza|flu|malaria|tubercul\w*|sepsis|sickle|gene therapy|genetic disease|stem cells?|smok\w*|alcohol\w*|opioid\w*|exercise|aspirin|metformin|ibuprofen|paracetamol|\w{3,}(?:itis|osis|aemia|emia|pathy|ectomy|mab|tinib|gliptin|gliflozin|glutide|statin|parib))\b/i;
const NOT_HEALTH = /\b(?:economic|economy|financial|great)\s+depression\b|\bcomputer virus\w*|\b(?:hypnosis of|osmosis|diagnosis of (?:faults?|machines?))\b/i;
export const healthQuestion = (q) => HEALTH.test(String(q).replace(NOT_HEALTH, ' '));

// what a question asks to be done with its subject, not the subject
const TASK_WORDS = /^(?:assess|evaluate|explain|describe|discuss|compare|comparing|classify|classified|measure\w*|scientists?|researchers?|experts?|main|major|key|current|recent|latest|consequences?|impacts?|effectiveness|reasons?|factors?|overview|summari[sz]e|review|say|does|using|used|urban|high|low|new)$/;
/** The articles whose title names the question's own subject; loose matches on "effectiveness" or "causes" do not count. */
export function onSubject(question, articles) {
  const ws = [...new Set(evidenceTerms(question).filter((w) => !TASK_WORDS.test(w)))];
  if (!ws.length) return [];
  const need = Math.min(ws.length, Math.max(2, Math.ceil(ws.length * 0.6)));
  return articles.filter((a) => { const t = a.title.toLowerCase(); return ws.filter((w) => w.split(' ').every((x) => t.includes(stemOf(x)))).length >= need; });
}

const stemOf = (w) => w.toLowerCase().slice(0, Math.max(4, Math.min(w.length, 7)));

// a group of diseases the papers name one by one
const GROUPS = [
  [/^(?:pulmonary|respiratory|lungs?)$/, ['pulmonary', 'respiratory', 'lung', 'asthma', 'COPD', 'bronchiectasis', 'pneumonia']],
  [/^(?:cardiovascular|cardiac|heart)$/, ['cardiovascular', 'cardiac', 'heart', 'coronary', 'myocardial', 'stroke']],
  [/^(?:renal|kidneys?)$/, ['renal', 'kidney', 'CKD']],
  [/^(?:hepatic|liver)$/, ['hepatic', 'liver', 'cirrhosis', 'NAFLD']],
  [/^(?:cancers?|tumou?rs?|neoplasms?)$/, ['cancer', 'carcinoma', 'neoplasm', 'tumor', 'tumour']],
];
const wordings = (w) => GROUPS.find(([re]) => re.test(w))?.[1] ?? [w];
const GENERIC = /^(?:diseases?|disorders?|conditions?|syndromes?|illness(?:es)?|health|levels?|intake|use)$/;

/** The question's subjects, each required in the title: "(reflux[ti]) AND (lung[ti] OR asthma[ti] ...)". */
export function titleQuery(words) {
  const own = words.filter((w) => !GENERIC.test(w)).slice(0, 5);
  return own.length < 2 ? null : own.map((w) => `(${wordings(w).map((x) => `${x}[ti]`).join(' OR ')})`).join(' AND ');
}

const LINKING = /^(?:during|before|after|within|while|through|among|using|given|receiving|undergoing|very|extremely|highly|\d[\d.]*-?(?:seconds?|minutes?|min|hours?|h|days?|weeks?|months?|years?|mg|g|ml|mcg))$/;

/** How many of the topic words an article states, its title counting double. */
function overlap(a, words, group = false) {
  const title = a.title.toLowerCase();
  const body = `${a.conclusion} ${a.abstract}`.toLowerCase();
  return words.reduce((n, w) => {
    const ways = (group ? wordings(w) : [w]).map((x) => x.split(' ').map(stemOf));
    const says = (hay) => ways.some((st) => st.every((x) => hay.includes(x)));
    return n + (says(title) ? 2 : says(body) ? 1 : 0);
  }, 0);
}

// an effect size stated in the abstract: "HR 1.43 (95% CI ...)"
const FIGURES = /\b(?:a?[HOR]Rs?|hazard ratios?|odds ratios?|relative risks?|risk ratios?)\b[^.]{0,40}?\d/i;

/** How well a paper suits a question on who goes on to develop what: figures, new cases, people followed. */
export const cohortFit = (a) => (FIGURES.test(a.abstract) ? 2 : 0)
  + (/\b(?:risk of|incidence|incident|cohort|prospective|longitudinal)\b/i.test(a.title) ? 1 : 0)
  - (/\b(?:mendelian|genetic|genome|loci)\b/i.test(a.title) ? 3 : 0) - (/\b(?:therapy|treatment|surgery|fundoplication)\b/i.test(a.title) ? 1 : 0);

// who was given it and in what form: rarely in the titles of the main papers
const ASIDE = /^(?:supplement\w*|therap\w+|treatments?|treating|older|elderly|aged|adults?|children|patients?|women|men|people|use|using|daily|dose\w*|intake|help\w*|better|good|safe\w*|work\w*|outcomes?|results?|benefit\w*|report\w*|affect\w*|impact\w*)$/;
/**
 * The best ranked papers with half the places kept for the newest much-cited ones, reviews first: the most
 * cited papers of all are often old, and later, larger trials may have found something else.
 */
export function withRecent(ranked, cites, max, now = new Date().getFullYear()) {
  const fresh = ranked.filter((a) => Number(a.year) >= now - 7 && cites.has(a.pmid)).sort((a, b) => a.tier - b.tier || cites.get(b.pmid) - cites.get(a.pmid));
  const half = Math.ceil(max / 2);
  // one review and one trial when there are both
  const newest = [...new Set([fresh[0], fresh.find((a) => a.tier !== fresh[0]?.tier), ...fresh])].filter(Boolean).slice(0, half);
  return [...newest, ...ranked.filter((a) => !newest.includes(a))].slice(0, max);
}
/** Does the question limit itself to old age ("adults over 75", "aged 80 and older", "the elderly")? */
export const oldAge = (q) => /\b(?:over|above|aged?|older than|at least|past)\s+(?:the age of\s+)?(?:6[05]|7\d|8\d|9\d)\b(?!\s*%)|\b(?:6[05]|7\d|8\d)\s*(?:\+|(?:years )?(?:and|or) (?:older|over|above))|\b(?:elderly|older (?:adults|people|patients)|very old|octogenarians?)\b/i.test(q);
const OLD_TITLE = /\b(?:elderly|older|oldest|very old|geriatric|octogenarians?|aged (?:≥|>|&gt;|over )?\s?(?:[678]\d)|[78]\d years)/i;
/** Europe PMC searches for the most cited reviews and trials with the question's subjects in the title: of all years, and of the last seven. */
export function citedQueries(words, now = new Date().getFullYear(), old = false) {
  const all = words.filter((w) => !GENERIC.test(w) && !ASIDE.test(w));
  const own = all.slice(0, 3);
  if (own.length < 2) return [];
  const one = (w) => (w.includes(' ') || w.includes('-') ? `TITLE:"${w}"` : w.length > 4 ? `TITLE:${w.replace(/(?:es|s)$/, '')}*` : `TITLE:${w}`);
  const build = (ws) => `${ws.map(one).join(' AND ')} AND (PUB_TYPE:"Meta-Analysis" OR PUB_TYPE:"Systematic Review" OR PUB_TYPE:"Randomized Controlled Trial") AND SRC:MED NOT PUB_TYPE:"Retracted Publication"`;
  const base = build(own);
  const out = [base, `${base} AND PUB_YEAR:[${now - 7} TO ${now}]`];
  // trials in old age say so in their titles
  if (old) out.push(`${base} AND (TITLE:elderly OR TITLE:older OR TITLE:aged OR TITLE:oldest)`);
  // the last thing named is often who or what it was for: "... in adolescents"
  if (all.length > 3) out.push(build([...all.slice(0, 2), all[all.length - 1]]));
  return out;
}

/**
 * Reviews and RCTs for the question. Searches with every topic word, then with fewer, and keeps
 * the articles that state the most topic words. Null when PubMed holds nothing relevant; throws when it cannot be read.
 */
export async function literature(question, max = 4) {
  // a hazard ratio is reported by trials as well: alone it does not ask for cohort studies
  const cohorts = asksForCohorts(question.replace(/\bhazard ratios?\b/gi, ' '));
  const figures = !cohorts && asksForFigures(question);
  const tiers = cohorts ? [TIERS[0], COHORT_TIER] : figures ? [...TIERS, STUDY_TIER] : TIERS;
  // a precise question names more than eight things; its linking words and durations find nothing
  const words = evidenceTerms(question).filter((w) => !figures || !LINKING.test(w))
    .filter((w, i, all) => all.findIndex((x) => stemOf(x) === stemOf(w)) === i).slice(0, figures ? 10 : 8);
  if (!words.length) return null;
  const seen = new Map();
  let total = 0;
  let read = 0;
  const lengths = [...new Set([words.length, Math.ceil(words.length * 0.75), Math.ceil(words.length / 2)])].filter((n) => n >= Math.min(2, words.length));
  const inTitles = cohorts ? titleQuery(words) : null;
  if (inTitles) {
    const got = await Promise.all(tiers.map((tier) => findArticles(inTitles, tier, 8).catch(() => null)));
    got.forEach((r, k) => {
      if (!r) return;
      read++;
      total += r.count;
      for (const a of r.articles) if (!seen.has(a.pmid)) seen.set(a.pmid, { ...a, kind: tiers[k].kind, tier: k });
    });
  }
  for (const n of seen.size >= 3 ? [] : lengths) {
    const query = words.slice(0, n).join(' ');
    const got = await Promise.all(tiers.map((tier) => findArticles(query, tier, 8).catch(() => null)));
    got.forEach((r, k) => {
      if (!r) return;
      read++;
      if (n === lengths[0]) total += r.count;
      for (const a of r.articles) if (!seen.has(a.pmid)) seen.set(a.pmid, { ...a, kind: tiers[k].kind, tier: k });
    });
    if (seen.size >= 8) break;
  }
  // the reviews and trials everyone cites on the subject: a relevance search ranks them below newer, looser matches
  const cites = new Map();
  if (!cohorts) {
    const lists = await Promise.all(citedQueries(words, undefined, oldAge(question)).map((q) => mostCited(q, 6).catch(() => [])));
    lists.flat().forEach((p) => cites.set(p.pmid, p.cites));
    const missing = [...cites.keys()].filter((id) => !seen.has(id));
    for (const a of missing.length ? await articlesFor(missing.map((id) => `${id}[uid]`).join(' OR '), 12).catch(() => []) : []) {
      if (a.types.some((t) => /^retracted publication$/i.test(t))) continue;
      const review = a.types.some((t) => /meta-analysis|systematic review/i.test(t));
      if (a.abstract.length > 150) seen.set(a.pmid, { ...a, kind: TIERS[review ? 0 : 1].kind, tier: review ? 0 : 1 });
    }
  }
  if (!read) throw new Error('PubMed could not be read'); // not the same as holding nothing
  const need = Math.max(2, Math.ceil(words.length * 0.6) + 1);
  const subjects = words.filter((w) => !GENERIC.test(w) && !ASIDE.test(w));
  // a paper that nowhere names two of the question's subjects is about something else
  const missed = (a) => subjects.filter((w) => !overlap(a, [w], cohorts)).length;
  const onTopic = (a) => missed(a) < 2;
  const fits = () => [...seen.values()].filter((a) => overlap(a, words, cohorts) >= need && !missed(a)).length;
  // a new field has few trials and systematic reviews: its first studies and its reviews are the evidence
  if (!cohorts && !figures && words.length >= 2 && fits() < 2) {
    const more = await Promise.all([EARLY_TIER, STUDY_TIER, REVIEW_TIER].flatMap((tier) => lengths.slice(0, 2).map((n) => findArticles(words.slice(0, n).join(' '), tier, 8).then((x) => ({ ...x, tier })).catch(() => null))));
    for (const x of more.filter(Boolean)) for (const a of x.articles) if (!seen.has(a.pmid) && a.abstract.length > 150) seen.set(a.pmid, { ...a, kind: x.tier.kind, tier: x.tier === REVIEW_TIER ? 3 : 2, early: x.tier === EARLY_TIER });
  }
  const year = question.match(/\bpublished\s+in\s+(20\d\d)\b/i)?.[1];
  const ranked = [...seen.values()].map((a) => ({ ...a, score: overlap(a, words, cohorts) + (a.tier === 0 && !/protocol/i.test(a.title) ? 1 : 0) + Math.log10(1 + (cites.get(a.pmid) ?? 0)) + (year && String(a.year) === year ? 4 : 0) + (a.early ? 3 : 0) + (oldAge(question) && OLD_TITLE.test(a.title) ? 3 : 0) - (cohorts || figures ? 0 : missed(a) * 1.5) + (cohorts ? cohortFit(a) : figures && FIGURES.test(a.abstract) ? 2 : 0) }))
    .filter((a) => !/^(?:withdrawn|retracted)\b/i.test(a.title))
    .filter((a) => a.score >= need).sort((x, y) => y.score - x.score || Number(y.year) - Number(x.year));
  if (!ranked.length) return null;
  const close = ranked.filter(onTopic);
  if (close.length >= (cohorts || figures ? max : 2)) ranked.splice(0, ranked.length, ...close);
  // asked for cohort results: the cohorts themselves beside the reviews, not reviews alone
  const picked = cohorts ? [...ranked.filter((a) => a.tier === 1 && FIGURES.test(a.abstract)).slice(0, Math.ceil(max / 2)), ...ranked.filter((a) => a.tier === 0)].slice(0, max) : withRecent(ranked, cites, max);
  if (picked.length < max) picked.push(...ranked.filter((a) => !picked.includes(a)).slice(0, max - picked.length));
  return { articles: picked, count: Math.max(total, ranked.length), terms: words, cohorts, figures };
}

/** The sentences of an abstract that give effect sizes, for a question that asks for them. */
export function withFigures(a, words = []) {
  const all = a.abstract.split(/(?<=[.!?])\s+(?=[A-Z])/);
  const says = (s) => words.filter((w) => w.split(' ').every((x) => s.toLowerCase().includes(stemOf(x)))).length;
  // the figures on what was asked first, then in the abstract's own order
  return all.filter((s) => FIGURES.test(s) && /\d\.\d/.test(s)).map((s, i) => ({ s, i, n: says(s) })).sort((x, y) => y.n - x.n || x.i - y.i).slice(0, 2).map((x) => x.s).join(' ');
}

const firstSentences = (s, n = 2) => s.split(/(?<=[.!?])\s+(?=[A-Z])/).slice(0, n).join(' ');

/** Answer text and sources for a literature result. */
export function describeLiterature(lit) {
  const arts = lit.articles.slice(0, 4);
  const figuresOf = (a) => withFigures(a, lit.figures ? lit.terms : []);
  const items = arts.map((a) => `PMID ${a.pmid}${(lit.figures || lit.cohorts) && a.doi ? `, DOI ${a.doi}` : ''} (${a.year}, ${a.kind}) "${clip(a.title, lit.figures ? 200 : 120)}": ${(lit.cohorts || lit.figures) && figuresOf(a) ? `${clip(figuresOf(a), 420)} Conclusion: ` : ''}${clip(firstSentences(a.conclusion || a.abstract), 320)}`);
  return {
    text: `Published evidence (PubMed systematic reviews and ${lit.cohorts ? 'cohort or other observational studies' : lit.figures || lit.articles.some((a) => a.tier === 2 || a.tier === 3) ? 'trials, other primary studies and reviews' : 'randomised trials'}, ${arts.length} most relevant shown, searched for: ${lit.terms.join(' ')}). ${items.join(' ')} These are the authors' own ${lit.cohorts || lit.figures ? 'figures and conclusions' : 'conclusions'}, quoted from the abstracts, not a new analysis.`,
    sources: arts.map((a) => a.url),
    pmids: arts.map((a) => a.pmid),
  };
}

const SUMMARY = `You answer a health research question from the numbered PubMed abstracts given, and nothing else.
Write 2 to 4 plain sentences that answer the question directly (what the trials or reviews found, with effect sizes when the abstracts state them), citing each claim as [PMID n] using only the PMIDs given.
An association seen in a cohort is not a cause: word it as an association.
If the abstracts do not answer the question, say so. State who was studied only as the abstract gives it: a trial in people aged 60 to 80 is described as that, never as including many of the narrower group asked about. When studies differ, say so, give the newest reviews and largest trials first with their years, and do not rest the answer on older ones alone. When asked for figures, open with the one study that matches the population, intervention and outcome asked about: each group's rate, the effect size and both bounds of its confidence interval, what was compared, and its DOI when given; say whether the interval includes no effect. No advice, no outside facts.
Reply as JSON: {"answer": "..."}`;

/** A short direct answer written by the model from the articles' abstracts, or null. */
export async function summarise(question, lit, chat) {
  const arts = lit.articles.slice(0, 4);
  const docs = arts.map((a) => `PMID ${a.pmid}${a.doi ? `, DOI ${a.doi}` : ''} (${a.year}, ${a.kind}): ${a.title}\n${clip(a.abstract || a.conclusion, 2200)}`).join('\n\n');
  const messages = [{ role: 'system', content: SUMMARY }, { role: 'user', content: `Question: ${topicOf(question)}\n\n${docs}` }];
  const known = new Set(arts.map((a) => a.pmid));
  const dois = Object.fromEntries(arts.filter((a) => a.doi).map((a) => [a.doi, a.pmid]));
  const t0 = Date.now();
  const reply = (await chat(messages, { maxTokens: 1500, timeoutMs: 20000 })).replace(/\s*【\s*(PMID[^】]*)】/g, " [$1]");
  // a unit the abstract does not give for its figure is taken out
  const checked = (text) => text && ownUnits(text, arts.map((a) => ({ title: a.title, text: a.abstract || a.conclusion || '' })), (part) => [...part.matchAll(/PMID:?\s*(\d+)/gi)].map((m) => arts.find((a) => a.pmid === m[1])).filter(Boolean).map((a) => ({ title: a.title, text: a.abstract || a.conclusion || '' })));
  const answer = checked(usableSummary(reply, known, dois));
  if (answer || Date.now() - t0 > 12000) return answer;
  console.error(`summary rejected: ${clip(reply, 200)}`);
  return checked(usableSummary(await chat([...messages, { role: 'assistant', content: reply }, { role: 'user', content: 'That reply cannot be used: it must be JSON {"answer": "..."}, at most four sentences, each finding cited as [PMID n] with only the PMIDs given. Reply again.' }], { maxTokens: 1500, timeoutMs: 9000 }), known, dois));
}

/** The answer in the model's reply; null when it cites nothing, or anything it was not given. */
export function usableSummary(reply, known, dois = {}) {
  const text = String(reply).replace(/<think>[\s\S]*?<\/think>/g, '').replace(/```(?:json)?/g, '');
  let answer;
  try { answer = String(JSON.parse(text.match(/\{[\s\S]*\}/)?.[0] ?? '').answer ?? '').trim(); } catch { return null; }
  // a paper cited by its DOI alone is the same paper: its PMID is put in
  for (const [doi, pmid] of Object.entries(dois)) answer = answer.replaceAll(`PMID ${pmid}, DOI ${doi}`, `PMID ${pmid}`).replaceAll(`DOI ${doi}`, `PMID ${pmid}`);
  const cited = [...answer.matchAll(/PMID:?\s*(\d+)/gi)].map((m) => m[1]);
  return answer.length < 30 || answer.length > 1800 || !cited.length || cited.some((id) => !known.has(id)) ? null : answer;
}
