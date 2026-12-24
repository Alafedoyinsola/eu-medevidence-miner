// Research questions about named ClinicalTrials.gov studies ("Verify NCT02366663 outcome in
// ClinicalTrials.gov v2: enrollment count, phase, and whyStopped note"), answered from each study's
// record (API v2). The fields the question asks for come first.
import { clip } from '../http.js';
import { ctgovStudy, nctIds } from '../sources/ctgov.js';

export const NCT_QUESTION = /\bNCT\d{8}\b/i;

const has = (re, q) => re.test(q);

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
    { asked: has(/\b(?:start|completion|dates?)\b/i, q), text: `started ${s.start ?? 'not stated'}, primary completion ${s.primary_completion ?? 'not stated'}, completion ${s.completion ?? 'not stated'}` },
    { asked: has(/\bconditions?\b|\bdisease\b/i, q), text: `conditions ${s.conditions.join(', ') || 'not stated'}` },
    { asked: has(/\binterventions?\b|\bdrugs?\b|\barms?\b/i, q), text: `interventions ${s.interventions.join(', ') || 'not stated'}` },
    { asked: has(/\b(?:study\s+)?design\b|\ballocation\b|\bmask(?:ing|ed)\b|\bblind(?:ed|ing)?\b|\brandomi[sz]ed\b|\bstudy type\b/i, q), text: `study type and design ${[s.study_type, s.perspective, s.model, s.allocation, s.purpose ? `purpose ${s.purpose}` : null, s.masking ? `masking ${s.masking}` : null].filter(Boolean).join(', ') || 'not stated'}` },
    { asked: has(/\blast\s+update|\bupdated?\b|\bfirst\s+posted\b|\bposted\b/i, q), text: `first posted ${s.first_posted ?? 'not stated'}, last update posted ${s.last_update ?? 'not stated'}` },
    { asked: has(/\bprimary (?:outcome|endpoint)s?\b|\bendpoints?\b|\bresults?\b/i, q), text: `primary outcome ${s.primary_outcomes.length ? `"${clip(s.primary_outcomes[0], 140)}"` : 'not stated'}; results ${s.has_results ? 'posted' : 'not posted'}` },
  ];
  // the rest of the core record follows the asked-for fields
  const core = [0, 1, 2, 3];
  const order = [...fields.filter((f) => f.asked), ...core.map((i) => fields[i]).filter((f) => !f.asked)];
  const limits = has(/\blimitations?\b|\bcaveats?\b|\buncertaint|\bevidence\b/i, q)
    ? ` Limitations: this is the sponsor-entered registry record, not peer-reviewed findings; status and enrollment can lag the study itself (last update posted ${s.last_update ?? 'not stated'}); results are ${s.has_results ? 'posted on the registry but not appraised here' : 'not posted, so nothing here speaks to efficacy or safety'}.`
    : '';
  return `${s.id} ("${clip(s.title ?? s.official_title ?? 'untitled', 120)}"): ${order.map((f) => f.text).join('; ')}.${limits}`;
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
  return { answer: parts.join(' '), brief, source_count: sources.length, sources, as_of: today, ctgov: { count: studies.length, studies } };
}
