// ClinicalTrials.gov (API v2) study records, by NCT number.
import { cached, getJson } from '../http.js';

/** NCT numbers in a text, upper-cased. */
export const nctIds = (text) => [...new Set((String(text).match(/\bNCT\d{8}\b/gi) ?? []).map((s) => s.toUpperCase()))];

const PHASE = { EARLY_PHASE1: 'early phase 1', PHASE1: 'phase 1', PHASE2: 'phase 2', PHASE3: 'phase 3', PHASE4: 'phase 4', NA: 'not applicable' };
const words = (s) => (s ? String(s).toLowerCase().replace(/_/g, ' ') : null);

/** The study record for an NCT number, or null when ClinicalTrials.gov has none. */
export async function ctgovStudy(nct) {
  const id = nct.toUpperCase();
  return cached(`ctg|${id}`, 6 * 3600_000, async () => {
    const r = await getJson('ClinicalTrials.gov', `https://clinicaltrials.gov/api/v2/studies/${id}?format=json`, { allow404: true })
      .catch((e) => { if (e instanceof SyntaxError) return null; throw e; }); // a 404 page that is not JSON
    const p = r?.protocolSection;
    if (!p) return null;
    const id_ = p.identificationModule ?? {};
    const st = p.statusModule ?? {};
    const d = p.designModule ?? {};
    const sp = p.sponsorCollaboratorsModule ?? {};
    const out = p.outcomesModule ?? {};
    return {
      id,
      title: id_.briefTitle ?? null,
      official_title: id_.officialTitle ?? null,
      acronym: id_.acronym ?? null,
      status: words(st.overallStatus),
      why_stopped: st.whyStopped ?? null,
      start: st.startDateStruct?.date ?? null,
      primary_completion: st.primaryCompletionDateStruct?.date ?? null,
      completion: st.completionDateStruct?.date ?? null,
      first_posted: st.studyFirstPostDateStruct?.date ?? null,
      last_update: st.lastUpdatePostDateStruct?.date ?? null,
      study_type: words(d.studyType),
      phases: (d.phases ?? []).map((x) => PHASE[x] ?? words(x)),
      enrollment: d.enrollmentInfo?.count ?? null,
      enrollment_type: words(d.enrollmentInfo?.type),
      allocation: words(d.designInfo?.allocation),
      // how it is set up: cohort and prospective for an observational study, parallel and treatment for a trial
      model: words(d.designInfo?.observationalModel ?? d.designInfo?.interventionModel),
      perspective: words(d.designInfo?.timePerspective),
      purpose: words(d.designInfo?.primaryPurpose),
      masking: words(d.designInfo?.maskingInfo?.masking),
      conditions: p.conditionsModule?.conditions ?? [],
      interventions: (p.armsInterventionsModule?.interventions ?? []).map((x) => x.name).filter(Boolean),
      // everything said about what is given, and what the background only mentions
      given_text: [id_.briefTitle, id_.officialTitle, ...(p.armsInterventionsModule?.interventions ?? []).flatMap((x) => [x.name, x.description, ...(x.otherNames ?? [])]), ...(p.armsInterventionsModule?.armGroups ?? []).flatMap((x) => [x.label, x.description])].filter(Boolean).join(' '),
      about_text: [p.descriptionModule?.briefSummary, p.descriptionModule?.detailedDescription, p.eligibilityModule?.eligibilityCriteria, ...(p.conditionsModule?.keywords ?? [])].filter(Boolean).join(' '),
      arms: (p.armsInterventionsModule?.armGroups ?? []).length,
      sponsor: sp.leadSponsor?.name ?? null,
      locations: (p.contactsLocationsModule?.locations ?? []).map((l) => ({ facility: l.facility ?? null, city: l.city ?? null, country: l.country ?? null })),
      primary_outcomes: (out.primaryOutcomes ?? []).map((o) => o.measure).filter(Boolean),
      has_results: Boolean(r.hasResults),
      url: `https://clinicaltrials.gov/study/${id}`,
      api_url: `https://clinicaltrials.gov/api/v2/studies/${id}`,
    };
  });
}
