// A question about how OpenCitations Meta records one paper ("how many semicolon-separated author entries
// does that release list?"): answered from the catalogue's own live entry, not from PubMed.
import { getJson } from '../http.js';

export const catalogueAsked = (q) => /\bopen\s?citations\b/i.test(q);
const bare = (s) => String(s ?? '').replace(/\s*\[[^\]]*\]/g, '').trim();
const ids = (s) => String(s ?? '').match(/\[([^\]]*)\]/)?.[1] ?? '';

/** The answer from one catalogue entry; null when it holds nothing. */
export function sayEntry(question, row, today = new Date().toISOString().slice(0, 10)) {
  if (!row?.title) return null;
  const raw = String(row.author ?? '').split(/;\s*/).map((a) => a.trim()).filter(Boolean);
  const people = raw.map(bare), n = people.length;
  const many = /\b(?:how many|number of|count of|count the)\b[^.?]{0,60}\bauthors?\b/i.test(question);
  const last = /\b(?:last|final|senior)\b[^.?]{0,20}\bauthor/i.test(question);
  const first = !last && /\bfirst\b[^.?]{0,20}\bauthor|\bauthor[^.?]{0,30}\bfirst\b/i.test(question);
  const facts = [
    ['type', /\b(?:type|kind) of (?:work|publication|resource|document)|\b(?:publication|resource|work|document) type\b|\btype (?:field|column|value)\b/i, row.type], ['publication date', /\bpub_date\b|\bpublication (?:date|year)\b|\bwhat (?:year|date)\b|\bwhen\b/i, row.pub_date],
    ['venue', /\bvenue\b|\bjournal\b/i, bare(row.venue)], ['volume', /\bvolume\b/i, row.volume], ['issue', /\bissue\b/i, row.issue], ['pages', /\bpages?\b/i, row.page], ['publisher', /\bpublisher\b/i, bare(row.publisher)],
    ['identifiers', /\bomid\b|\bidentifiers?\b(?! (?:the|before|in))|\bpmid\b/i, row.id],
  ];
  const parts = [];
  if (many) parts.push(n ? `${n}. OpenCitations Meta lists ${n} author ${n === 1 ? 'entry' : 'entries'} for this paper${n > 1 ? ', separated by semicolons' : ''}: ${people.slice(0, 20).join('; ')}${n > 20 ? `; and ${n - 20} more` : ''}.` : 'OpenCitations Meta lists no author entries for this paper.');
  else if (n && (first || last)) parts.push(`The ${first ? 'first' : 'last'} author entry in OpenCitations Meta is "${first ? people[0] : people[n - 1]}"${ids(first ? raw[0] : raw[n - 1]) ? ` (identifiers in brackets: ${ids(first ? raw[0] : raw[n - 1])})` : ''}, ${n === 1 ? 'the only one' : `of ${n}`}.`);
  const asked = facts.filter(([, re, v]) => re.test(question) && v);
  if (asked.length) parts.push(`${parts.length ? 'It also gives' : 'OpenCitations Meta gives'} ${asked.map(([k, , v]) => `${k}: ${v}`).join('; ')}.`);
  if (!parts.length && !n) return null;
  const release = question.match(/\b((?:19|20)\d\d-\d\d-\d\d)\b/)?.[1];
  const shown = new Set(asked.map(([k]) => k));
  parts.push(`The entry is "${row.title}"${many || !n ? '' : `, by ${people.slice(0, 12).join('; ')}${n > 12 ? ` and ${n - 12} more` : ''}`}${facts.filter(([k, , v]) => v && !shown.has(k)).map(([k, , v]) => `; ${k} ${v}`).join('')}.`);
  parts.push(`Read live from the OpenCitations Meta service on ${today}${release ? `; the ${release} release file itself was not opened, so an entry changed since then would differ` : ''}.`);
  return { answer: parts.join(' '), n, lead: many ? `${n} author entries: ${people[0] ?? 'none'}` : first ? `First author: ${people[0]}` : last ? `Last author: ${people[n - 1]}` : row.title };
}

/** Looks the paper up by DOI or PMID and answers from its entry; null when it cannot be read. */
export async function catalogueAnswer(question, named) {
  const id = named?.doi ? `doi:${named.doi.toLowerCase()}` : named?.pmid ? `pmid:${named.pmid}` : null;
  if (!id) return null;
  const url = `https://api.opencitations.net/meta/v1/metadata/${id}`;
  const row = (await getJson('OpenCitations', url, { timeoutMs: 8000 }))?.[0];
  const said = sayEntry(question, row);
  if (!said) return null;
  const doi = named.doi ?? row.id?.match(/doi:(\S+)/)?.[1], pmid = row.id?.match(/pmid:(\d+)/)?.[1];
  const sources = [url, ...(doi ? [`https://doi.org/${doi}`] : []), ...(pmid ? [`https://pubmed.ncbi.nlm.nih.gov/${pmid}/`] : [])];
  return { answer: said.answer, brief: said.lead.length > 80 ? `${said.lead.slice(0, 77)}...` : said.lead, source_count: sources.length, sources, parsed: { paper: doi ?? pmid }, as_of: new Date().toISOString().slice(0, 10), ctis: null, isrctn: null };
}
