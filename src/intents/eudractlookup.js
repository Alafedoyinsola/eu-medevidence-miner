// Research questions that name an old-style EU trial by its EudraCT number, answered from its record
// in the EU Clinical Trials Register: title, sponsor, who takes part, design, phase, status, results.
import { clip } from '../http.js';
import { COUNTRIES, findCountries } from '../parse.js';
import { euctrRecord } from '../sources/euctr.js';

export const EUDRACT_RE = /(?<![\d-])(?:19|20)\d{2}-\d{6}-\d{2}(?![\d-])/g;
const NAMES = { ...Object.fromEntries(Object.entries(COUNTRIES).map(([name, [code]]) => [code, name])), GB: 'United Kingdom', '3RD': 'outside the EU/EEA' };
const nameOf = (code) => NAMES[code] ?? code;
const yes = (f, k) => f.get(k)?.trim() === 'Yes';
const list = (a) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a.at(-1)}`);

const AGES = [['F.1.1.1', 'in utero'], ['F.1.1.2', 'preterm newborns'], ['F.1.1.3', 'newborns (0-27 days)'], ['F.1.1.4', 'infants and toddlers (28 days-23 months)'], ['F.1.1.5', 'children (2-11 years)'], ['F.1.1.6', 'adolescents (12-17 years)'], ['F.1.2', 'adults (18-64 years)'], ['F.1.3', 'elderly people (65 years and over)']];
const PHASES = [['E.7.1', 'Phase I (human pharmacology)'], ['E.7.2', 'Phase II (therapeutic exploratory)'], ['E.7.3', 'Phase III (therapeutic confirmatory)'], ['E.7.4', 'Phase IV (therapeutic use)']];
const GROUPS = [['F.3.3.3', 'pregnant women'], ['F.3.3.4', 'nursing women'], ['F.3.3.5', 'emergency situations'], ['F.3.3.6', 'people who cannot give consent personally']];

function population(f) {
  const ages = AGES.filter(([k]) => yes(f, k)).map(([, w]) => w);
  const sex = yes(f, 'F.2.1') && yes(f, 'F.2.2') ? 'female and male' : yes(f, 'F.2.1') ? 'female only' : yes(f, 'F.2.2') ? 'male only' : null;
  const [healthy, patients] = [f.get('F.3.1'), f.get('F.3.2')];
  const special = GROUPS.filter(([k]) => yes(f, k)).map(([, w]) => w);
  const kind = healthy || patients ? `healthy volunteers: ${healthy || 'not stated'}; patients: ${patients || 'not stated'}${special.length ? `; specific vulnerable groups: ${list(special)}` : ''}` : null;
  const planned = f.get('F.4.2.2') || f.get('F.4.1');
  return [ages.length && `ages covered: ${list(ages)}`, sex, kind, f.get('E.1.1') && `condition: ${clip(f.get('E.1.1'), 200)}`, planned && `${planned} participants planned${f.get('F.4.2.2') ? ' in the whole trial' : ''}`].filter(Boolean).join('; ');
}

function design(f) {
  const blind = yes(f, 'E.8.1.2') ? 'open-label' : yes(f, 'E.8.1.4') ? 'double-blind' : yes(f, 'E.8.1.3') ? 'single-blind' : null;
  const other = f.get('E.8.1.7.1');
  const versus = [yes(f, 'E.8.2.2') && 'placebo', yes(f, 'E.8.2.1') && 'another medicine', yes(f, 'E.8.2.3') && (f.get('E.8.2.3.1') || 'another comparator')].filter(Boolean);
  const arms = f.get('E.8.2.4');
  return [f.get('E.8.1.1') && (yes(f, 'E.8.1.1') ? 'randomised' : 'not randomised'), f.get('E.8.1') && (yes(f, 'E.8.1') ? 'controlled' : 'no control group'), blind, other && clip(other.toLowerCase(), 80), yes(f, 'E.8.1.5') && 'parallel-group', yes(f, 'E.8.1.6') && 'crossover', versus.length && `compared with ${list(versus)}`, arms && `${arms} treatment arm${arms === '1' ? '' : 's'}`].filter(Boolean).join(', ');
}

/** One trial told from its record, in the order such questions ask. */
export function describe(r, question, wanted = []) {
  const f = r.protocol ?? new Map();
  const where = r.states.map((s) => `${nameOf(s.code)}${s.status ? ` (${s.status.toLowerCase()})` : ''}`);
  const missing = wanted.filter((c) => !r.states.some((s) => s.code === c));
  const phases = PHASES.filter(([k]) => yes(f, k)).map(([, w]) => w);
  const res = r.results;
  const asks = (re) => re.test(question);
  const lines = [
    f.get('A.3') && `Title: "${clip(f.get('A.3'), 420)}".`,
    f.get('B.1.1') && `Sponsor: ${f.get('B.1.1')}${f.get('B.1.3.4') ? ` (${f.get('B.1.3.4')})` : ''}${f.get('B.4.1') && f.get('B.4.1') !== f.get('B.1.1') ? `, with support from ${f.get('B.4.1')}` : ''}${f.get('A.4.1') ? `; protocol code ${f.get('A.4.1')}` : ''}${f.get('A.5.2') ? `; ClinicalTrials.gov ${f.get('A.5.2')}` : ''}.`,
    f.size && `Study population: ${population(f)}.`,
    f.size && design(f) && `Design: ${design(f)}.`,
    phases.length && `Phase: ${list(phases)}.`,
    asks(/\b(?:objective|aims?|purpose|goal)\b/i) && f.get('E.2.1') && `Main objective: ${clip(f.get('E.2.1'), 500)}`,
    asks(/\bend ?-?points?\b|\boutcomes?\b/i) && f.get('E.5.1') && `Primary end point: ${clip(f.get('E.5.1'), 500)}`,
    asks(/\binclusion|\beligib|\bcriteria\b/i) && f.get('E.3') && `Main inclusion criteria: ${clip(f.get('E.3'), 600)}`,
    asks(/\b(?:drug|medicine|product|intervention|treatment|vaccine|imp)\b/i) && (f.get('D.3.1') || f.get('D.2.1.1.1')) && `Product tested: ${[f.get('D.3.1'), f.get('D.2.1.1.1')].filter(Boolean).join(', trade name ')}.`,
    where.length && `Protocol records held for: ${list(where)}.`,
    res ? `Results: posted on the register${res.first ? ` (first published ${res.first}${res.version && res.version !== res.first ? `, current version ${res.version}` : ''})` : ''}${res.enrolled ? `; ${res.enrolled} participants enrolled worldwide` : ''}${res.ended ? `; the trial ended on ${res.ended}` : ''}.` : 'Results: none posted on the register.',
  ].filter(Boolean);
  const from = r.state ? `${nameOf(r.state.code)}'s protocol record` : 'the results record';
  const gap = missing.length && r.states.length ? ` The register holds no record from ${list(missing.map(nameOf))} for this trial, so ${from} is used.` : '';
  return `EudraCT ${r.id}, from ${from} in the EU Clinical Trials Register.${gap}\n${lines.join('\n')}\nRecord: ${r.url}${r.results_url && r.results_url !== r.url ? `\nResults: ${r.results_url}` : ''}`;
}

/** The answer for the EudraCT numbers a question names; null when there is none or the register cannot be read. */
export async function eudractAnswer(question) {
  const ids = [...new Set(question.match(EUDRACT_RE) ?? [])].slice(0, 4);
  if (!ids.length) return null;
  const wanted = findCountries(question).map((c) => COUNTRIES[c]?.[0]).filter(Boolean);
  let got;
  try { got = await Promise.all(ids.map((id) => euctrRecord(id, wanted))); } catch (err) { console.error(`EU Clinical Trials Register failed: ${err.message}`); return null; }
  const today = new Date().toISOString().slice(0, 10);
  const found = got.filter(Boolean);
  const none = ids.filter((_, i) => !got[i]);
  const parts = found.map((r) => describe(r, question, wanted));
  if (none.length) parts.push(`${list(none)}: the EU Clinical Trials Register shows no public record for ${none.length > 1 ? 'these numbers' : 'this number'}. Phase 1 trials in adults only are not public there unless they belong to a paediatric plan.`);
  const sources = found.length ? found.flatMap((r) => [r.url, r.results_url].filter(Boolean)) : [`https://www.clinicaltrialsregister.eu/ctr-search/search?query=${ids[0]}`];
  const f0 = found[0];
  return {
    answer: `${parts.join('\n\n')}\n\nRead live from the register on ${today}.`,
    brief: clip(f0 ? `EudraCT ${f0.id}: ${f0.protocol?.get('B.1.1') ?? 'record found'}, results ${f0.results ? 'posted' : 'not posted'}` : `EudraCT ${ids[0]}: no public record`, 80),
    source_count: new Set(sources).size, sources: [...new Set(sources)], as_of: today,
  };
}
