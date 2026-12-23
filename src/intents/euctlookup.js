// Research questions about named EU trials ("Can patients in Netherlands join EU trial
// 2024-515539-31-00? Check where it is authorised in CTIS and give its sponsor and current status."),
// answered from each trial's CTIS record: where it is authorised, its status there, sponsor, dates.
import { clip } from '../http.js';
import { COUNTRIES, NON_CTIS, findCountries } from '../parse.js';
import { ctisByNumber, EUCT_RE } from '../sources/ctis.js';

export const EUCT_QUESTION = /\b(?:19|20)\d{2}-\d{6}-\d{2}-\d{2}\b/;

const iso2 = (name) => COUNTRIES[name]?.[0] ?? null;
const OPEN = new Set(['Ongoing, recruiting']);
const NOT_YET = new Set(['Under evaluation', 'Authorised, recruitment pending', 'Ongoing, recruitment pending']);

/** Whether a patient in `country` could take part, from the trial's status in that member state. */
function joinSentence(t, country) {
  if (NON_CTIS.has(country)) return `${country} is not in CTIS, so this EU record says nothing about sites there.`;
  if (!t.countries.includes(country)) {
    return `${country} is not one of the member states where this trial is authorised (${t.countries.join(', ') || 'none listed'}), so it has no ${country} sites under this EU record.`;
  }
  const st = t.country_status[country] ?? t.status;
  const when = t.country_decisions[iso2(country)];
  const base = `${country} is one of the authorised member states${when ? ` (authorised ${when})` : ''}; status there: ${st}.`;
  if (OPEN.has(st)) return `${base} So patients in ${country} may be able to join if they meet its eligibility criteria; enrolment is through the trial sites, not the register.`;
  if (NOT_YET.has(st)) return `${base} Recruitment has not started there yet, so patients cannot join at the moment.`;
  return `${base} Recruitment there is over, so new patients cannot join.`;
}

function trialSentence(t, question) {
  const where = t.countries.map((c) => {
    const d = t.country_decisions[iso2(c)];
    const st = t.country_status[c];
    return `${c}${d || st ? ` (${[d ? `authorised ${d}` : null, st && st !== t.status ? st.toLowerCase() : null].filter(Boolean).join(', ')})` : ''}`;
  });
  const bits = [
    `authorised in ${where.length} member state${where.length === 1 ? '' : 's'}: ${where.join(', ') || 'none listed'}`,
    `overall status ${t.status}`,
    `sponsor ${t.sponsor ?? 'not stated'}${t.sponsor_type ? ` (${t.sponsor_type.toLowerCase()})` : ''}`,
    t.phase ? t.phase : null,
    t.condition ? `condition ${t.condition}` : null,
    t.enrolment ? `${t.enrolment} participants planned in the EU/EEA` : null,
    t.start_date_eu ? `EU start ${t.start_date_eu}${t.end_date_eu ? `, EU end ${t.end_date_eu}` : ''}` : null,
    /\bresults?\b/i.test(question) ? `results ${t.results_posted ? 'posted' : 'not posted'}` : null,
  ].filter(Boolean);
  return `${t.id} ("${clip(t.short_title ? `${t.short_title}: ${t.title}` : t.title, 140)}"): ${bits.join('; ')}.`;
}

/** The research answer for the EU trial numbers a question names, or null when CTIS has none of them. */
export async function euctAnswer(question) {
  const ids = [...new Set(question.match(EUCT_RE) ?? [])].slice(0, 5);
  if (!ids.length) return null;
  let trials;
  try {
    trials = await ctisByNumber(ids);
  } catch {
    return null; // CTIS could not be read: the caller goes on to the usual search
  }
  const today = new Date().toISOString().slice(0, 10);
  if (!trials.length) {
    const answer = `${ids.join(', ')} ${ids.length > 1 ? 'are' : 'is'} not in the EU Clinical Trials Information System (CTIS) as of ${today}: its public register has no trial with ${ids.length > 1 ? 'these numbers' : 'that number'}. Check the number (an EU trial number looks like 2024-515539-31-00); a trial authorised under the old directive may sit only in the legacy EudraCT register if it was never transitioned.`;
    return { answer, brief: clip(`CTIS ${ids[0]}: not found`, 80), source_count: 1, sources: ['https://euclinicaltrials.eu/ctis-public/search'], as_of: today, ctis: { count: 0, trials: [] } };
  }
  const countries = findCountries(question).filter((c) => c !== '*EU');
  const parts = [];
  for (const t of trials) {
    parts.push(trialSentence(t, question));
    for (const c of countries) parts.push(joinSentence(t, c));
  }
  const missing = ids.filter((id) => !trials.some((t) => t.id === id));
  if (missing.length) parts.push(`${missing.join(', ')} ${missing.length > 1 ? 'are' : 'is'} not in CTIS (it may be a legacy EudraCT trial never transitioned).`);
  parts.push(`Source: EU Clinical Trials Information System (CTIS) public record${trials.length > 1 ? 's' : ''}, as of ${today}. A registered status is not a guarantee that a given site is enrolling.`);
  const t0 = trials[0];
  const brief = clip(`CTIS ${t0.id}: ${t0.status}, ${t0.countries.map(iso2).filter(Boolean).join('/')}${trials.length > 1 ? ` (+${trials.length - 1})` : ''}`, 80);
  const sources = ['https://euclinicaltrials.eu/ctis-public/search', ...trials.map((t) => t.url)];
  return { answer: parts.join(' '), brief, source_count: sources.length, sources, as_of: today, ctis: { count: trials.length, trials } };
}
