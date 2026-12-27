// Does a text (an authorised indication) cover the condition a claim names?
import { norm } from '../sources/ema.js';

const STOPWORDS = new Set('the a an and or of in for to with by from adults adult patients patient people treatment treat treating therapy use used indicated indication eu europe european union ema fda us usa'.split(' '));

export const stem = (w) => w.replace(/(es|s|ity|ic|al)$/, '');

// "type 1 diabetes", "stage 3", "hepatitis B": the number or letter decides which disease it is
const KIND = /\b(type|stage|phase|class|grade|hepatitis|influenza|factor|hiv)[\s-]+([1-9]|i{1,3}|iv|[abc])\b/gi;
const NOT_FOR = /\b(?:not (?:be )?(?:indicated|recommended|used|approved|for|intended|effective)|should not|contraindicated)\b/i;
/** False when the phrase names one kind of a disease that the text does not cover, or covers only to exclude it. */
export function sameKind(phrase, text) {
  const kinds = [...phrase.matchAll(KIND)];
  const said = String(text).split(/(?<=[.;])\s+|\n+/).filter((s) => !NOT_FOR.test(s)).join(' ');
  return kinds.every(([, w, n]) => new RegExp(`\\b${w}s?[\\s-]+(?:(?:[1-9]|i{1,3}|iv|[abc])\\s*(?:,|/|and|or)\\s*(?:${w}[\\s-]+)?)*${n}\\b`, 'i').test(said));
}

export function coverage(phrase, text) {
  const terms = norm(phrase).split(' ').filter((w) => w.length > 2 && !STOPWORDS.has(w));
  if (!terms.length) return null;
  const hay = norm(text);
  const hit = terms.filter((t) => hay.includes(t) || hay.includes(stem(t)));
  return { phrase: phrase.trim(), terms, hit, covered: hit.length / terms.length >= 0.75 && sameKind(phrase, text), partial: hit.length > 0, kind: sameKind(phrase, text) };
}
