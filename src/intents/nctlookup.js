// Research questions about named ClinicalTrials.gov studies ("Verify NCT02366663 outcome in
// ClinicalTrials.gov v2: enrollment count, phase, and whyStopped note"), answered from each study's
// record (API v2). The fields the question asks for come first.
import { clip } from '../http.js';
import { ctgovStudy, nctIds } from '../sources/ctgov.js';

export const NCT_QUESTION = /\bNCT\d{8}\b/i;

const has = (re, q) => re.test(q);

/** Where a study runs: every site when there are few, otherwise the count by country and the first sites. */
export function sitesText(locations = []) {
  if (!locations.length) return 'locations: none listed on the record';
  const name = (l) => [l.facility, l.city, l.country].filter(Boolean).join(', ');
  if (locations.length <= 6) return `${locations.length} location${locations.length > 1 ? 's' : ''}: ${locations.map(name).join(' | ')}`;
  const by = {};
  for (const l of locations) by[l.country ?? 'country not stated'] = (by[l.country ?? 'country not stated'] ?? 0) + 1;
  const countries = Object.entries(by).sort((a, b) => b[1] - a[1]);
  return `${locations.length} locations in ${countries.length} countr${countries.length > 1 ? 'ies' : 'y'} (${countries.slice(0, 15).map(([c, n]) => `${c} ${n}`).join(', ')}${countries.length > 15 ? ` and ${countries.length - 15} more` : ''}), including ${locations.slice(0, 5).map(name).join(' | ')}`;
}

const DRUG = /\b[a-z]{3,}(?:mab|nib|ciclib|parib|rasib|glutide|gliflozin|gliptin|statin|platin|taxel|leucel|nercept|tacept|bercept|sartan|prazole|conazole|navir|tegravir|buvir)\b/gi;

/** A drug the question ties to the study that the record does not list as given: said, not passed over. */
export function drugNote(s, question) {
  if (nctIds(question).length !== 1 || s.given_text === undefined) return '';
  const has = (t, d) => t.toLowerCase().includes(d);
  const off = [...new Set((question.match(DRUG) ?? []).map((d) => d.toLowerCase()))].filter((d) => !has(s.given_text, d));
  if (!off.length) return '';
  const does = s.interventions.length ? ` The registered interventions are: ${s.interventions.slice(0, 6).join(', ')}.` : ' The record lists no interventions.';
  return ` Note on the drug named in the question: ${off.map((d) => (has(s.about_text ?? '', d) ? `${d} appears only in the record's description or eligibility text, not as a registered intervention` : `the record does not mention ${d} by that name`)).join('; ')}.${does}`;
}

/** What this study's own design leaves open, from its record. */
export function designLimits(s) {
  const trial = s.study_type === 'interventional';
  return [
    trial && (s.model === 'single group' || s.arms === 1) ? 'it has a single group and no control arm, so it cannot show a treatment effect by comparison' : trial && s.allocation === 'non randomized' ? 'participants are not randomised, so groups may differ from the start' : s.study_type === 'observational' ? 'it is observational, so it can show associations but not cause' : null,
    trial && s.masking === 'none' ? 'it is open label (no masking)' : null,
    s.purpose === 'basic science' ? 'its stated purpose is basic science, not testing a treatment' : null,
    s.enrollment > 0 && s.enrollment < 100 ? `the ${s.enrollment_type === 'estimated' ? 'planned ' : ''}sample is small (${s.enrollment})` : null,
    s.enrollment_type === 'estimated' ? 'enrollment is a target, not a count of people enrolled' : null,
  ].filter(Boolean).join('; ');
}

/** One study's answer, the asked-for fields first. */
export function studySentence(s, question) {
  const q = question;
  const enrol = s.enrollment != null ? `${s.enrollment} participants (${s.enrollment_type ?? 'type not stated'})` : 'not stated';
  const phase = s.phases.length ? s.phases.join('/') : s.study_type === 'observational' ? 'phase not applicable (observational study)' : 'phase not stated';
  const status = `${s.status ?? 'not stated'}${s.why_stopped ? `; why stopped: "${clip(s.why_stopped, 160)}"` : s.status && /terminated|withdrawn|suspended/.test(s.status) ? '; no reason given' : ''}`;
  const fields = [
    { asked: has(/\benrol+(?:ment|led)?\b|\bparticipants?\b|\bsample size\b/i, q), text: `enrollment ${enrol}` },
    { asked: has(/\bphases?\b/i, q), text: phase === 'not applicable' ? 'phase not applicable' : phase },
    { asked: has(/\bstatus\b|\bwhy\s*stopped\b|\bwhystopped\b|\bstopped\b|\bterminat|(?<!primary |secondary )\boutcome\b(?! measure)/i, q), text: `overall status ${status}` },
    { asked: has(/\bsponsor|\bfunded\b|\bfunder\b/i, q), text: `lead sponsor ${s.sponsor ?? 'not stated'}` },
    { asked: has(/\b(?:locations?|sites?|countr(?:y|ies)|cit(?:y|ies)|facilit(?:y|ies)|hospitals?|where)\b/i, q), text: sitesText(s.locations) },
    { asked: has(/\b(?:start|completion|dates?)\b/i, q), text: `started ${s.start ?? 'not stated'}, primary completion ${dated(s.primary_completion)}, study completion ${dated(s.completion)}` },
    { asked: has(/\bconditions?\b|\bdisease\b/i, q), text: `conditions ${s.conditions.join(', ') || 'not stated'}` },
    { asked: has(/\binterventions?\b|\bdrugs?\b|\barms?\b/i, q), text: `interventions ${s.interventions.join(', ') || 'not stated'}` },
    { asked: has(/\b(?:study\s+)?design\b|\ballocation\b|\bmask(?:ing|ed)\b|\bblind(?:ed|ing)?\b|\brandomi[sz]ed\b|\bstudy type\b/i, q), text: `study type and design ${[s.study_type, s.perspective, s.model, s.allocation === 'na' ? 'allocation not applicable' : s.allocation, s.purpose ? `purpose ${s.purpose}` : null, s.masking ? `masking ${s.masking}` : null].filter(Boolean).join(', ') || 'not stated'}` },
    { asked: has(/\blast\s+update|\bupdated?\b|\bfirst\s+posted\b|\bposted\b/i, q), text: `first posted ${s.first_posted ?? 'not stated'}, last update posted ${s.last_update ?? 'not stated'}` },
    { asked: has(/\bprimary (?:outcome|endpoint)s?\b|\bendpoints?\b|\bresults?\b/i, q), text: `primary outcome ${s.primary_outcomes.length ? `"${clip(s.primary_outcomes[0], 140)}"` : 'not stated'}; results ${s.has_results ? 'posted' : 'not posted'}` },
  ];
  // the rest of the core record follows the asked-for fields
  const core = [0, 1, 2, 3];
  const order = [...fields.filter((f) => f.asked), ...core.map((i) => fields[i]).filter((f) => !f.asked)];
  const limits = has(/\blimitations?\b|\bcaveats?\b|\buncertaint|\bevidence\b/i, q)
    ? ` Limitations: this is the sponsor-entered registry record, not peer-reviewed findings; status and enrollment can lag the study itself (last update posted ${s.last_update ?? 'not stated'}); results are ${s.has_results ? 'posted on the registry but not appraised here' : 'not posted, so nothing here speaks to efficacy or safety'}.${designLimits(s) ? ` For this study in particular: ${designLimits(s)}.` : ''}`
    : '';
  // asked for the record on a given day: what it says now held then if it has not changed since
  const day = q.match(/\bas (?:of|at)\s+(20\d\d-\d\d-\d\d)\b/i)?.[1];
  const then = day && s.last_update ? (s.last_update <= day ? ` The record was last updated on ${s.last_update}, so this is also what it said on ${day}.` : ` The record was updated on ${s.last_update}, after ${day}, so it may have read differently then.`) : '';
  return `${s.id} ("${clip(s.title ?? s.official_title ?? 'untitled', 120)}"): ${order.map((f) => f.text).join('; ')}.${drugNote(s, question)}${then}${limits}`;
}

/** The research answer for the NCT numbers a question names, or null when none is on ClinicalTrials.gov. */
export async function nctAnswer(question) {
  const ids = nctIds(question).slice(0, 5);
  const read = await Promise.all(ids.map((id) => ctgovStudy(id).then((s) => ({ s }), (err) => ({ err }))));
  const studies = read.map((r) => r.s).filter(Boolean);
  const today = new Date().toISOString().slice(0, 10);
  if (!studies.length) {
    // ClinicalTrials.gov could not be read: the caller goes on to the other registers
    if (read.some((r) => r.err)) return null;
    const answer = `${ids.join(', ')} ${ids.length > 1 ? 'are' : 'is'} not on ClinicalTrials.gov as of ${today}: the study record API (v2) has no study with ${ids.length > 1 ? 'these numbers' : 'that number'}. Check the number; an NCT number has eight digits.`;
    const sources = ids.map((id) => `https://clinicaltrials.gov/api/v2/studies/${id}`);
    return { answer, brief: clip(`${ids[0]}: not on ClinicalTrials.gov`, 80), source_count: sources.length, sources, as_of: today, ctgov: { count: 0, studies: [] } };
  }
  const missing = ids.filter((id, k) => !read[k].s && !read[k].err);
  const parts = [
    ...studies.map((s) => studySentence(s, question)),
    missing.length ? `${missing.join(', ')} ${missing.length > 1 ? 'are' : 'is'} not on ClinicalTrials.gov.` : null,
    `Source: ClinicalTrials.gov study record${studies.length > 1 ? 's' : ''} (API v2), as of ${today}.`,
  ].filter(Boolean);
  const s0 = studies[0];
  const brief = clip(`${s0.id}: ${s0.status ?? '?'}, ${s0.phases.join('/') || 'no phase'}, n=${s0.enrollment ?? '?'}${studies.length > 1 ? ` (+${studies.length - 1} more)` : ''}`, 80);
  const sources = studies.flatMap((s) => [s.url, s.api_url]);
  return { answer: parts.join(' '), brief, source_count: sources.length, sources, as_of: today, ctgov: { count: studies.length, studies: studies.map((s) => ({ ...s, location_count: s.locations?.length ?? 0, locations: (s.locations ?? []).slice(0, 25) })) } };
}

/** A completion date still ahead is the sponsor's estimate, and is said to be one. */
export function dated(d, today = new Date().toISOString().slice(0, 10)) {
  if (!d) return 'not stated';
  return d > today.slice(0, d.length) ? `${d} (estimated)` : d;
}
