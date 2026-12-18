// Does a text (an authorised indication) cover the condition a claim names?
import { norm } from '../sources/ema.js';

const STOPWORDS = new Set('the a an and or of in for to with by from adults adult patients patient people treatment treat treating therapy use used indicated indication eu europe european union ema fda us usa'.split(' '));

export const stem = (w) => w.replace(/(es|s|ity|ic|al)$/, '');

export function coverage(phrase, text) {
  const terms = norm(phrase).split(' ').filter((w) => w.length > 2 && !STOPWORDS.has(w));
  if (!terms.length) return null;
  const hay = norm(text);
  const hit = terms.filter((t) => hay.includes(t) || hay.includes(stem(t)));
  return { phrase: phrase.trim(), terms, hit, covered: hit.length / terms.length >= 0.75, partial: hit.length > 0 };
}
