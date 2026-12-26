// A question about "that release" or "the attached page" with nothing attached and nothing named: no
// search can find it, and an answer built from whatever matched its words would be about something else.
const POINTS = /\b(?:of|in|on|from|by|for|to|at|with|does|did|is|was)\s+((?:that|this|the\s+(?:above|attached|following|given|provided|linked|same))\s+(?:(?:press|web|news|first|second|github|software)\s+)?(?:release|document|page|webpage|article|passage|text|abstract|table|record|entry|file|report|paper|post|excerpt|dataset|repository|message))(?=\s*[?.!]*\s*$|\s+(?:say|state|list|mention|give|report|name|show)s?\b)/i;

/** The words that point at something not supplied, or null. A name, number, quotation or link is something to search for. */
export function pointsAtNothing(question) {
  const q = String(question).trim();
  if (q.length > 250 || /\n|https?:|["“”]|\d/.test(q) || /\S\s+\p{Lu}/u.test(q)) return null;
  return q.match(POINTS)?.[1].toLowerCase() ?? null;
}

export function missingAnswer(question, today = new Date().toISOString().slice(0, 10)) {
  const what = pointsAtNothing(question);
  if (!what) return null;
  return {
    answer: `This cannot be answered as asked: the question refers to "${what}", but no text, title, link or identifier for it came with the request, so there is nothing to read the answer from. No answer is guessed. Send the text itself, or its title, URL, DOI or PMID, and the question can be answered from it.`,
    brief: `not supplied: ${what}`, source_count: 0, sources: [], parsed: null, as_of: today, ctis: null, isrctn: null,
  };
}
