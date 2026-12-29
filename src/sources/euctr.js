// The EU Clinical Trials Register (clinicaltrialsregister.eu): trials authorised under the old directive,
// by EudraCT number. One protocol record per member state, offered as plain text, and a results page.
import { cached, getText } from '../http.js';

const HOST = 'https://www.clinicaltrialsregister.eu/ctr-search';
const DAY = 24 * 3600_000;
const plain = (html) => html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

/** From the search page for one number: the countries holding a protocol, each one's status, and whether results are posted. */
export function parseHit(html, id) {
  const states = [...html.matchAll(new RegExp(`href="[^"]*/trial/${id}/([A-Z0-9]{2,3})"[^>]*>[\\s\\S]*?</a>([\\s\\S]{0,200}?\\([^)]{3,40}\\))?`, 'g'))]
    .map((m) => ({ code: m[1], status: plain(m[2] ?? '').match(/\(([^)]+)\)/)?.[1] ?? null }));
  return { states: states.filter((s, i) => states.findIndex((x) => x.code === s.code) === i), results: html.includes(`/trial/${id}/results"`) };
}

/** The labelled lines of a protocol record: field('F.3.1') is what follows its label; lines that carry on belong to the field above. */
export function parseProtocol(text) {
  const fields = new Map();
  let code = null;
  for (const line of text.replace(/\r/g, '').split('\n')) {
    const m = line.match(/^([A-Z](?:\.\d+)+)\s(.*)$/) ?? (/^P\. |^N\. /.test(line) ? line.match(/^([PN])\. (.*)$/) : null);
    if (m) {
      const at = m[2].indexOf(': ') >= 0 ? m[2].indexOf(': ') : m[2].endsWith(':') ? m[2].length - 1 : -1;
      const label = at < 0 ? m[2] : m[2].slice(0, at);
      code = null;
      if (at < 0 || /\([a-z]{2}\)$/.test(label)) continue; // the same field in the national language
      const key = /^[PN]$/.test(m[1]) ? `${m[1]} ${label.trim()}` : m[1];
      const value = m[2].slice(at + 1).trim();
      if (!fields.has(key)) { fields.set(key, value); code = key; } else if (value && !/^F\./.test(key)) fields.set(`${key}#${[...fields.keys()].filter((k) => k.startsWith(key)).length + 1}`, value);
    } else if (code && line.trim()) fields.set(code, `${fields.get(code)} ${line.trim()}`.trim());
    else if (!line.trim()) code = null;
  }
  return fields;
}

/** The dates and enrolment a results page gives. */
export function parseResults(html) {
  const t = plain(html);
  const date = (label) => t.match(new RegExp(`${label}\\s+(\\d{1,2} [A-Z][a-z]{2} \\d{4})`))?.[1] ?? null;
  return { version: date('This version publication date'), first: date('First version publication date'), ended: date('Global end of trial date'), enrolled: t.match(/Worldwide total number of subjects\s+(\d+)/)?.[1] ?? null };
}

/** The register's record for a EudraCT number, from the protocol of the country asked for when there is one; null when it has none. */
export async function euctrRecord(id, wanted = []) {
  const hit = parseHit(await cached(`euctr|${id}`, DAY, () => getText('EU Clinical Trials Register', `${HOST}/search?query=${id}`, { timeoutMs: 15000 })), id);
  if (!hit.states.length && !hit.results) return null;
  const state = hit.states.find((s) => wanted.includes(s.code)) ?? hit.states.find((s) => s.code === 'GB') ?? hit.states[0] ?? null;
  const [protocol, results] = await Promise.all([
    state ? cached(`euctr|${id}|${state.code}`, DAY, () => getText('EU Clinical Trials Register', `${HOST}/rest/download/trial/${id}/${state.code}`, { timeoutMs: 15000 })).then(parseProtocol) : null,
    hit.results ? cached(`euctr|${id}|results`, DAY, async () => parseResults(await getText('EU Clinical Trials Register', `${HOST}/trial/${id}/results`, { timeoutMs: 15000 }))).catch(() => ({})) : null,
  ]);
  return { id, states: hit.states, state, protocol, results, url: state ? `${HOST}/trial/${id}/${state.code}` : `${HOST}/trial/${id}/results`, results_url: hit.results ? `${HOST}/trial/${id}/results` : null };
}
