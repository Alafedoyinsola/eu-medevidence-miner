// ClinicalTrials.gov, searched by condition and place: the stand-in when ISRCTN cannot be read.
import { cached, getJson } from '../http.js';

const said = (s) => { const t = String(s ?? 'UNKNOWN').toLowerCase().replace(/_/g, ' '); return t[0].toUpperCase() + t.slice(1); };

/** `anywhere` also matches a treatment or method, not only the condition. */
/** { total, trials } newest update first; `total` counts every match, `trials` holds the first 10. */
/**
 * Trials of a method or treatment anywhere in the world. A search on loose words finds much that only
 * mentions them, so the exact phrase leads, then its last two words ("CRISPR base editing": "base editing").
 */
export async function worldTrials({ term, ...rest }) {
  const ws = term.split(/\s+/);
  const phrases = [...new Set([ws.length > 1 ? `"${term}"` : term, ws.length > 2 ? `"${ws.slice(-2).join(' ')}"` : null].filter(Boolean))];
  const got = await Promise.all(phrases.map((t) => ctgovTrials({ ...rest, term: t, anywhere: true })));
  const k = got.findIndex((r) => r.total >= 3);
  if (k >= 0) return { ...got[k], matched: phrases[k].replace(/"/g, '') };
  return { ...(await ctgovTrials({ ...rest, term, anywhere: true })), matched: term };
}

export async function ctgovTrials({ term, places = [], phases = [], status = null, anywhere = false }) {
  const q = new URLSearchParams({ [anywhere ? 'query.term' : 'query.cond']: term, countTotal: 'true', pageSize: '10', sort: 'LastUpdatePostDate:desc', fields: 'NCTId,BriefTitle,OverallStatus,Phase,LeadSponsorName,EnrollmentCount' });
  if (places.length) q.set('query.locn', places.map((p) => `"${p}"`).join(' OR '));
  if (phases.length) q.set('filter.advanced', phases.map((p) => `AREA[Phase]PHASE${p}`).join(' OR '));
  if (/^recruiting/i.test(status ?? '')) q.set('filter.overallStatus', 'RECRUITING');
  return cached(`ctg|${q}`, 30 * 60_000, async () => {
    const r = await getJson('ClinicalTrials.gov', `https://clinicaltrials.gov/api/v2/studies?${q}`, { timeoutMs: 10000 });
    if (!Array.isArray(r.studies)) throw new Error('ClinicalTrials.gov: no study list');
    const trials = r.studies.map(({ protocolSection: s }) => ({
      id: s.identificationModule.nctId, title: s.identificationModule.briefTitle ?? '', status: said(s.statusModule?.overallStatus),
      phases: (s.designModule?.phases ?? []).map((p) => p.replace(/^(?:EARLY_)?PHASE/, '')).filter((p) => /^\d$/.test(p)), countries: [],
      enrolment: s.designModule?.enrollmentInfo?.count ?? null, sponsor: s.sponsorCollaboratorsModule?.leadSponsor?.name ?? null, url: `https://clinicaltrials.gov/study/${s.identificationModule.nctId}`,
    }));
    return { total: r.totalCount ?? trials.length, trials };
  });
}
