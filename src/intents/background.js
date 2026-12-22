// A research question outside clinical trials (history, places, technology): answered from English
// Wikipedia. The service fetches the passages itself; the model only writes a short answer that cites
// them, and an answer that cites nothing it was given is replaced by the quoted passages.
import { clip } from '../http.js';
import { chat, llmEnabled, llmModel } from '../sources/llm.js';
import { wikipediaEvidence } from './llmverdict.js';

const SYSTEM = `You answer a research question using only the numbered Wikipedia passages given.
Write 2 to 4 plain sentences that answer it directly, with the specific names, dates and numbers the passages state, citing each fact as [1], [2] and so on.
If the passages do not answer the question, say exactly what they do and do not establish. No outside facts.
Reply as JSON: {"answer": "..."}`;

/** Check a model answer: it must cite, and only passages that exist. */
export function groundedAnswer(text, n) {
  let answer;
  try { answer = String(JSON.parse(String(text).replace(/<think>[\s\S]*?<\/think>/g, '').replace(/```(?:json)?/g, '').match(/\{[\s\S]*\}/)?.[0] ?? '').answer ?? '').trim(); } catch { return null; }
  const cited = [...answer.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1]));
  if (answer.length < 30 || answer.length > 1200 || !cited.length || cited.some((k) => k < 1 || k > n)) return null;
  return answer;
}

const QWORDS = new Set('in which what when where who whom whose why how was were is are did does do the a an of to for on at by with and or years year about'.split(' '));
/** The question's key words, for a Wikipedia search. */
export const keyWords = (q) => q.replace(/[?!.]+$/, '').split(/\s+/).filter((w) => !QWORDS.has(w.toLowerCase())).join(' ');

/** { text, sources } for the question, or null when Wikipedia has nothing on it. */
export async function backgroundAnswer(question) {
  const ev = await wikipediaEvidence(question, { query: keyWords(question) });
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
    : `From Wikipedia: ${ev.slice(0, 2).map((e, k) => `[${k + 1}] ${e.title.replace(/^Wikipedia: /, '')}: ${clip(e.text, 500)}`).join(' ')} Sources: ${refs}.`;
  return { text, sources: ev.map((e) => e.url), modelWritten: Boolean(answer) };
}
