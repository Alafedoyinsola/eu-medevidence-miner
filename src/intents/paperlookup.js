// A question about one published paper, named by its author ("the NEJM hydroxychloroquine study by
// Geleris"), its PMID or its DOI: answered from that paper's own PubMed record.
import { clip } from '../http.js';
import { articlesFor } from '../sources/pubmed.js';
import { evidenceTerms, summarise } from './literature.js';

const JOURNALS = [
  [/\b(?:NEJM|New England Journal(?: of Medicine)?)\b/i, 'N Engl J Med'], [/\bJAMA\b/, 'JAMA'], [/\bBMJ\b/, 'BMJ'],
  [/\b(?:the\s+)?Lancet\b/i, 'Lancet'], [/\bAnnals of Internal Medicine\b/i, 'Ann Intern Med'], [/\bNature Medicine\b/i, 'Nat Med'],
];
const WORK = '(?:stud(?:y|ies)|trial|paper|article|report|analysis|publication|meta-analysis|review)';
const NAME = "((?:(?:van|von|de|der|den|la|le|del|di|al)[ -]){0,2}\\p{Lu}[\\p{L}'’-]+(?:\\s\\p{Lu}[\\p{L}'’-]+)?)";
const NOT_NAMES = /^(?:The|In|On|Phase|EU|UK|US|WHO|FDA|EMA|NIH|Pfizer|Moderna|AstraZeneca|Novartis|Roche|Merck|Sanofi|Bayer|GSK|University|Oxford|Harvard|Cochrane)\b/;

/** What names the paper: { pmid } or { doi } or { author }, with the journal when given; null when nothing does. */
export function namedPaper(question) {
  const q = String(question);
  const journal = JOURNALS.find(([re]) => re.test(q));
  const pmid = q.match(/\bPMID:?\s*(\d{5,9})\b/i)?.[1];
  if (pmid) return { pmid };
  const doi = q.match(/\b10\.\d{4,9}\/[^\s"<>?]+/)?.[0].replace(/[.,;:)\]]+$/, '');
  if (doi) return { doi };
  const m = q.match(new RegExp(`\\b${WORK}\\b[^.?!]{0,90}?\\bby\\s+(?:Dr\\.?\\s+)?${NAME}`, 'u'))
    ?? q.match(new RegExp(`${NAME}\\s+(?:et\\s+al\\b|and\\s+(?:colleagues|co-?workers)\\b)`, 'u'))
    ?? (journal ? q.match(new RegExp(`${NAME}['’]s?\\s[^.?!]{0,60}\\b${WORK}\\b`, 'u')) : null);
  if (!m || NOT_NAMES.test(m[1])) return null;
  const author = m[1].split(/\s+/).pop(); // "Joshua Geleris" is indexed by family name
  return { author, journal: journal?.[1] ?? null, journalRe: journal?.[0] ?? null };
}

/** How the study assigned its treatment, from the publication types first, then its own words. */
export function designOf(a) {
  const types = a.types.join('; ');
  const own = `${a.title}. ${a.abstract}`;
  if (/meta-analysis|systematic review/i.test(`${types} ${a.title}`)) return { randomised: null, label: 'a systematic review or meta-analysis' };
  if (/randomi[sz]ed controlled trial/i.test(types) || /\b(?:were|was|we)\s+(?:then\s+)?randomly\s+(?:assigned|allocated)|\bunderwent randomi[sz]ation|\brandomi[sz]ed,? (?:double-blind|controlled|open-label|placebo)[^.]{0,60}\btrial\b/i.test(a.abstract) && !/observational|cohort/i.test(`${types} ${a.title}`)) return { randomised: true, label: 'a randomised controlled trial' };
  if (/observational study/i.test(types) || /\b(?:observational|cohort|case-control|cross-sectional|retrospective|registry-based|propensity)\b/i.test(own)) return { randomised: false, label: `${/\bcohort\b/i.test(a.title) ? 'a cohort (observational)' : /case-control/i.test(a.title) ? 'a case-control (observational)' : 'an observational'} study` };
  return null;
}

// "who is the first author", "what author name is written ...", "who wrote it"
const ASKS_AUTHOR = /\b(?:who\s+(?:wrote|(?:co-?)?authored|(?:is|are|was|were)\s+the\s+(?:(?:first|lead|last|senior|corresponding)\s+)?authors?)|(?:what|which)\s+(?:is\s+the\s+)?(?:(?:first|lead|last|senior)\s+)?authors?(?:['’]s?)?(?:\s+names?)?|names?\s+(?:of\s+)?the\s+(?:(?:first|lead|last|senior)\s+)?authors?)\b/i;
/** The names asked for, as PubMed lists them; null when the question asks for no author. */
export function authorsAsked(question, a) {
  const people = a.people ?? a.authors ?? [];
  if (!ASKS_AUTHOR.test(question) || !people.length) return null;
  const last = /\b(?:last|senior)\s+author/i.test(question);
  const lead = last ? `The last author is ${people.at(-1)}.` : `The first author is ${people[0]}.`;
  const all = people.length > 1 ? ` Authors, in order: ${people.slice(0, 12).join(', ')}${people.length > 12 ? ` and ${people.length - 12} more` : ''}.` : ' PubMed lists no other author.';
  return `${lead}${all}${/\bbracket/i.test(question) ? " This is the name in PubMed's author list, which prints no identifiers in brackets; a release that does may write it differently (family name first, say)." : ''}`;
}

const sentencesOf = (s) => String(s).split(/(?<=[.!?])\s+(?=[A-Z])/);

/** The answer from the paper's record, or null when no paper is named or none matches. */
export async function paperAnswer(question, chat = null, named = namedPaper(question)) {
  if (!named) return null;
  let found;
  if (named.pmid) found = await articlesFor(`${named.pmid}[uid]`, 1);
  else if (named.doi) found = await articlesFor(`"${named.doi}"[doi]`, 1);
  else {
    const bare = question.replace(new RegExp(`\\b${named.author}\\b`, 'gu'), ' ').replace(named.journalRe ?? /$^/, ' ');
    const words = evidenceTerms(bare).filter((w) => !/^(?:papers?|trials?|identifiers?|stable|randomi[sz]\w*|blind\w*|design\w*|observational|find|found|report\w*|colleagues|et|al|hospitali[sz]ed)$/.test(w));
    const at = named.journal ? ` AND "${named.journal}"[ta]` : '';
    if (!words.length && !at) return null; // a surname alone names nobody
    const topic = words.slice(0, 5);
    for (const [who, ws] of [['1au', topic], ['1au', topic.slice(0, 1)], ['au', topic.slice(0, 2)]]) {
      const hits = await articlesFor(`${named.author}[${who}]${at}${ws.length ? ` AND ${ws.map((w) => `(${w})`).join(' AND ')}` : ''}`, 5);
      found = hits.filter((a) => a.abstract && (!topic.length || topic.some((w) => `${a.title} ${a.abstract}`.toLowerCase().includes(w.slice(0, 7)))));
      if (found.length) break;
    }
  }
  const a = found?.find((x) => x.abstract);
  if (!a) return null;
  const design = designOf(a);
  const asksDesign = /\b(?:randomi[sz]\w*|rct|observational|study design|type of study|design of)\b/i.test(question);
  const cite = `${a.authors[0] ?? 'Unnamed authors'}${a.authors.length > 1 ? ' et al.' : ''}, "${a.title.replace(/\.$/, '')}", ${a.journal}, ${a.year} (PMID ${a.pmid}${a.doi ? `, DOI ${a.doi}` : ''})`;
  const parts = [];
  if (a.types.some((t) => /^retracted publication$/i.test(t))) parts.push(`This paper has been RETRACTED (PubMed lists PMID ${a.pmid} as a retracted publication), so its findings should not be relied on.`);
  const who = authorsAsked(question, a);
  if (who) parts.push(`${who} The paper is ${cite}.`);
  else if (asksDesign && design) {
    const verdict = /\bobservational\b/i.test(question) && !/randomi[sz]|\brct\b/i.test(question)
      ? (design.randomised === false ? 'Yes. ' : 'No. ') : design.randomised === null ? 'It is not itself a randomised trial. ' : design.randomised ? 'Yes, it was randomised. ' : 'No, it was not randomised. ';
    const why = sentencesOf(a.abstract).filter((s) => /\b(?:randomly|randomi[sz]ation|observational|propensity|inverse probability|cohort|who (?:received|did not)|consecutive)\b/i.test(s) && !/\b(?:are|is) needed\b/i.test(s)).slice(0, 2).join(' ');
    parts.push(`${verdict}The paper is ${design.label}: ${cite}.${why ? ` Its abstract says: "${clip(why, 520)}"` : ''}`);
  } else {
    const summary = chat ? await summarise(question, { articles: [{ ...a, kind: design?.label ?? 'study' }] }, chat).catch(() => null) : null;
    if (summary) parts.push(summary);
    parts.push(`The paper is ${cite}${design ? `, ${design.label}` : ''}.`);
  }
  const results = a.parts.filter((p) => /result|finding/i.test(p.label)).map((p) => p.text).join(' ');
  const main = sentencesOf(results || a.abstract).filter((s) => /\b(?:ratio|95% (?:CI|confidence)|P\s?[<=]|percent|%)/.test(s) && !/baseline/i.test(s)).slice(-2).join(' ');
  if (main && !who) parts.push(`Main result: "${clip(main, 520)}"`);
  if (a.conclusion && !who && !main.includes(a.conclusion)) parts.push(`Authors' conclusion: "${clip(a.conclusion, 420)}"`);
  const ncts = [...new Set(a.abstract.match(/\bNCT\d{8}\b/g) ?? [])];
  if (ncts.length) parts.push(`Registered as ${ncts.join(', ')}.`);
  parts.push(`Read from the paper\'s PubMed record ${who ? '(its author list)' : '(abstract and publication types), not its full text'}.`);
  const sources = [a.url, ...(a.doi ? [`https://doi.org/${a.doi}`] : []), ...ncts.map((n) => `https://clinicaltrials.gov/study/${n}`)];
  return { answer: parts.join(' '), brief: clip(`PMID ${a.pmid}: ${design?.label ?? 'paper'}`, 80), source_count: sources.length, sources, parsed: { paper: named.pmid ?? named.doi ?? named.author }, as_of: new Date().toISOString().slice(0, 10), ctis: null, isrctn: null, pubmed: { pmids: [a.pmid], terms: [] } };
}
