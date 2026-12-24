// Published evidence for a research question: PubMed systematic reviews / meta-analyses, then
// randomised trials, each cited by PMID with its authors' own conclusion. Used when a question asks
// what the evidence shows (not which trials are registered), and when the trial registers find nothing.
import { clip } from '../http.js';
import { findArticles, TIERS } from '../sources/pubmed.js';

// instructions and lead-ins that say how to answer, not what about
const INSTRUCTIONS = [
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
  'evidence evidence-based answer study studies trial trials research data effect effects effective efficacy efficacious ' +
  'reduce reduces reduced reducing lower lowers lowered decrease decreases increase increases improve improves improved prevent prevents cause causes ' +
  'risk rate rates main conclusion people patients adults randomized randomised controlled show shows showed suggest suggests').split(' '));

/** The question with answering instructions removed. */
export function topicOf(question) {
  let q = ` ${question} `;
  for (const re of INSTRUCTIONS) q = q.replace(re, ' ');
  return q.replace(/\s+/g, ' ').trim();
}

/** PubMed search words for a question, most specific first. */
export function evidenceTerms(question) {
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
  /\b(?:evidence|meta-?analys[ie]s|systematic\s+reviews?|cochrane|efficac\w*|effective(?:ness)?|reduc\w+|prevent\w*|improv\w+|treat\w*|caus\w+|lower\w*|increas\w+|protect\w*|shorten\w*|risks?|safe(?:ty)?|side\s+effects?|vaccin\w+|therap\w+|supplement\w*|mortality|incidence|outcomes?\s+of|benefits?|harms?)\b/i.test(q)
  && !/\b(?:recruiting|registered|enrolling|sites?\s+in|which\s+(?:trials|studies)\s+are)\b/i.test(q);

const stemOf = (w) => w.toLowerCase().slice(0, Math.max(4, Math.min(w.length, 7)));

/** How many of the topic words an article states, its title counting double. */
function overlap(a, words) {
  const title = a.title.toLowerCase();
  const body = `${a.conclusion} ${a.abstract}`.toLowerCase();
  return words.reduce((n, w) => {
    const st = w.split(' ').map(stemOf);
    return n + (st.every((x) => title.includes(x)) ? 2 : st.every((x) => body.includes(x)) ? 1 : 0);
  }, 0);
}

/**
 * Reviews and RCTs for the question. Searches with every topic word, then with fewer, and keeps
 * the articles that state the most topic words. Null when PubMed holds nothing relevant; throws when it cannot be read.
 */
export async function literature(question, max = 4) {
  const words = evidenceTerms(question).slice(0, 8);
  if (!words.length) return null;
  const seen = new Map();
  let total = 0;
  let read = 0;
  const lengths = [...new Set([words.length, Math.ceil(words.length * 0.75), Math.ceil(words.length / 2)])].filter((n) => n >= Math.min(2, words.length));
  for (const n of lengths) {
    const query = words.slice(0, n).join(' ');
    const got = await Promise.all(TIERS.map((tier) => findArticles(query, tier, 8).catch(() => null)));
    got.forEach((r, k) => {
      if (!r) return;
      read++;
      if (n === lengths[0]) total += r.count;
      for (const a of r.articles) if (!seen.has(a.pmid)) seen.set(a.pmid, { ...a, kind: TIERS[k].kind, tier: k });
    });
    if (seen.size >= 8) break;
  }
  if (!read) throw new Error('PubMed could not be read'); // not the same as holding nothing
  const need = Math.max(2, Math.ceil(words.length * 0.6) + 1);
  const ranked = [...seen.values()].map((a) => ({ ...a, score: overlap(a, words) + (a.tier === 0 ? 1 : 0) }))
    .filter((a) => a.score >= need).sort((x, y) => y.score - x.score || Number(y.year) - Number(x.year));
  if (!ranked.length) return null;
  return { articles: ranked.slice(0, max), count: Math.max(total, ranked.length), terms: words };
}

const firstSentences = (s, n = 2) => s.split(/(?<=[.!?])\s+(?=[A-Z])/).slice(0, n).join(' ');

/** Answer text and sources for a literature result. */
export function describeLiterature(lit) {
  const arts = lit.articles.slice(0, 4);
  const items = arts.map((a) => `PMID ${a.pmid} (${a.year}, ${a.kind}) "${clip(a.title, 120)}": ${clip(firstSentences(a.conclusion || a.abstract), 320)}`);
  return {
    text: `Published evidence (PubMed systematic reviews and randomised trials, ${arts.length} most relevant shown, searched for: ${lit.terms.join(' ')}). ${items.join(' ')} These are the authors' own conclusions, quoted from the abstracts, not a new analysis.`,
    sources: arts.map((a) => a.url),
    pmids: arts.map((a) => a.pmid),
  };
}

const SUMMARY = `You answer a health research question from the numbered PubMed abstracts given, and nothing else.
Write 1 to 3 plain sentences that answer the question directly (what the trials or reviews found, with effect sizes when the abstracts state them), citing each claim as [PMID n] using only the PMIDs given.
If the abstracts do not answer the question, say so. No advice, no outside facts.
Reply as JSON: {"answer": "..."}`;

/** A short direct answer written by the model from the articles' abstracts, or null. */
export async function summarise(question, lit, chat) {
  const arts = lit.articles.slice(0, 4);
  const docs = arts.map((a) => `PMID ${a.pmid} (${a.year}, ${a.kind}): ${a.title}\n${clip(a.abstract || a.conclusion, 1500)}`).join('\n\n');
  const text = String(await chat([{ role: 'system', content: SUMMARY }, { role: 'user', content: `Question: ${topicOf(question)}\n\n${docs}` }], { maxTokens: 1500, timeoutMs: 15000 }))
    .replace(/<think>[\s\S]*?<\/think>/g, '').replace(/```(?:json)?/g, '');
  let answer;
  try { answer = String(JSON.parse(text.match(/\{[\s\S]*\}/)?.[0] ?? '').answer ?? '').trim(); } catch { return null; }
  const cited = [...answer.matchAll(/PMID:?\s*(\d+)/gi)].map((m) => m[1]);
  const known = new Set(arts.map((a) => a.pmid));
  // dropped when it cites nothing, or anything it was not given
  if (answer.length < 30 || answer.length > 900 || !cited.length || cited.some((id) => !known.has(id))) return null;
  return answer;
}
