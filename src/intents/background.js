// A research question outside clinical trials (history, places, technology): answered from English
// Wikipedia and, for technical or research topics, arXiv abstracts. The service fetches the passages itself; the model only writes a short answer that cites
// them, and an answer that cites nothing it was given is replaced by the quoted passages.
import { clip } from '../http.js';
import { chat, llmEnabled, llmModel } from '../sources/llm.js';
import { arxivPapers } from '../sources/arxiv.js';
import { wikipediaEvidence } from './llmverdict.js';

const SYSTEM = `You answer a research question using only the numbered passages given.
Write 2 to 4 plain sentences (5 to 7 when a synthesis, review or comparison is asked for) that answer it directly, with the specific names, dates and numbers the passages state, citing each fact as [1], [2] and so on.
If the passages do not answer the question, say exactly what they do and do not establish. No outside facts.
Reply as JSON: {"answer": "..."}`;

/** Check a model answer: it must cite, and only passages that exist. */
export function groundedAnswer(text, n) {
  let answer;
  try { answer = String(JSON.parse(String(text).replace(/<think>[\s\S]*?<\/think>/g, '').replace(/```(?:json)?/g, '').match(/\{[\s\S]*\}/)?.[0] ?? '').answer ?? '').trim(); } catch { return null; }
  const cited = [...answer.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1]));
  if (answer.length < 30 || answer.length > 2200 || !cited.length || cited.some((k) => k < 1 || k > n)) return null;
  return answer;
}

const QWORDS = new Set('in which what when where who whom whose why how was were is are did does do the a an of to for on at by with and or years year about'.split(' '));
// the wording of the request itself: "Provide a comprehensive research synthesis on X" is about X
const REQUEST = /^\s*(?:please\s+)?(?:(?:can|could)\s+you\s+)?(?:provide|give(?:\s+me)?|write|prepare|produce|create|present|summari[sz]e|synthesi[sz]e|review|conduct|do)\s+(?:(?:an?|the|me|comprehensive|detailed|in-depth|thorough|brief|short|concise|complete|full|critical|technical|current|latest|recent|research|literature|evidence|scientific|academic|synthesis|summary|overview|review|analysis|report|comparison|survey|findings|state|of|art)\s+)*(?:on|of|about|into|for|regarding|comparing|covering)\s+/i;
export const subjectOf = (q) => { const s = q.replace(REQUEST, ''); return s.trim().length > 3 ? s : q; };

/** The question's key words, for a Wikipedia search. */
export const keyWords = (q) => subjectOf(q).replace(/[?!.]+$/, '').split(/\s+/).filter((w) => !QWORDS.has(w.toLowerCase())).join(' ');

/** Technical names (zkEVM, BERT, GPT-4): words with a capital after the first letter. */
export const technicalNames = (q) => [...new Set((subjectOf(q).match(/[\p{L}\p{N}][\p{L}\p{N}-]*/gu) ?? []).filter((w) => w.length > 2 && /\p{L}.*\p{Lu}/u.test(w) && /^[\p{L}\p{N}-]+$/u.test(w)))].slice(0, 3);
const RESEARCHY = /\b(?:research|papers?|literature|state[- ]of[- ]the[- ]art|benchmarks?|algorithms?|preprints?|arxiv|synthesis)\b/i;
const low = (s) => s.toLowerCase();

/** Up to three arXiv abstracts that state the question's technical names and most of its other words. */
async function papersFor(question) {
  if (!RESEARCHY.test(question)) return [];
  const names = technicalNames(question);
  const ws = [...new Set(low(keyWords(question)).match(/[\p{L}\p{N}-]{4,}/gu) ?? [])].filter((w) => !/^(?:between|versus|research|papers?|literature|latest|recent|current|compare|comparison|methods?|says?|shows?|type)$/.test(w));
  const terms = names.length ? names.slice(0, 2) : ws.slice(0, 4);
  if (!names.length && terms.length < 2) return [];
  const others = names.length ? ws.filter((w) => !names.some((n) => low(n) === w)).slice(0, 4) : [];
  let found = await arxivPapers(terms, others);
  if (!found.length && others.length) found = await arxivPapers(terms);
  const has = (p, w) => low(`${p.title} ${p.abstract}`).includes(low(w).replace(/s$/, ''));
  return found.map((p) => ({ p, n: ws.filter((w) => has(p, w)).length + terms.filter((w) => low(p.title).includes(low(w))).length * 2 }))
    .filter(({ p }) => terms.every((w) => has(p, w)))
    .sort((a, b) => b.n - a.n).slice(0, 3)
    .map(({ p }) => ({ title: `arXiv ${p.year}: ${p.title}`, url: p.url, text: clip(p.abstract, 1800), paper: true }));
}

async function passages(question) {
  const names = technicalNames(question);
  const [papers, wiki] = await Promise.all([
    papersFor(question).catch(() => []),
    wikipediaEvidence(question, { query: keyWords(question) }).catch(() => []),
  ]);
  // with papers in hand, an article that never mentions the technical name is about something else
  const kept = papers.length && names.length ? wiki.filter((e) => names.some((n) => low(`${e.title} ${e.text}`).includes(low(n)))) : wiki;
  return [...papers, ...kept].slice(0, 5);
}

/** { text, sources } for the question, or null when neither source has anything on it. */
export async function backgroundAnswer(question) {
  const ev = await passages(question);
  if (!ev.length) return null;
  const docs = ev.map((e, k) => `[${k + 1}] ${e.title}\n${e.text}`).join('\n\n');
  let answer = null;
  if (llmEnabled()) {
    answer = await chat([{ role: 'system', content: SYSTEM }, { role: 'user', content: `Question: ${question}\n\n${docs}` }], { maxTokens: 1500, timeoutMs: 15000 })
      .then((t) => groundedAnswer(t, ev.length)).catch(() => null);
  }
  const refs = ev.map((e, k) => `[${k + 1}] ${e.title.replace(/^Wikipedia: /, '')} (${e.url})`).join('; ');
  const text = answer
    ? `${answer} Sources: ${refs}. (Answer written by a language model, ${llmModel()}, from these passages, which this service fetched itself.)`
    : `From ${ev[0].paper ? 'arXiv' : 'Wikipedia'}: ${ev.slice(0, 2).map((e, k) => `[${k + 1}] ${e.title.replace(/^Wikipedia: /, '')}: ${clip(e.text, 500)}`).join(' ')} Sources: ${refs}.`;
  return { text, sources: ev.map((e) => e.url), modelWritten: Boolean(answer), papers: ev.filter((e) => e.paper).length };
}
