// ISRCTN registry (BMC / Springer Nature), the main UK trial register; it also holds trials from
// other countries. Public, keyless XML API: https://www.isrctn.com/api/query/format/default
import { XMLParser } from 'fast-xml-parser';
import { cached, getText } from '../http.js';
import { countryMatches, phasesIn } from '../parse.js';

const SOURCE = 'ISRCTN';
const LIMIT = 100;
const xml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@', removeNSPrefix: true, isArray: (n) => ['fullTrial', 'country', 'intervention', 'condition', 'trialCentre'].includes(n) });

const day = (s) => (s ? String(s).slice(0, 10) : null);
const txt = (v) => (v == null ? null : typeof v === 'object' ? v['#text'] ?? null : String(v));

/** ISRCTN has no status field; it is derived from the recruitment dates, as the ISRCTN site does. */
function statusOf(p, today) {
  const override = txt(p?.recruitmentStatusOverride);
  if (override) return override;
  const start = day(p?.recruitmentStart);
  const end = day(p?.recruitmentEnd);
  if (start && today < start) return 'Not yet recruiting';
  if (end && today > end) return 'Recruitment completed';
  if (start) return 'Recruiting';
  return 'Unknown';
}

const STATUS_OK = {
  recruiting: (s) => s === 'Recruiting',
  pending: (s) => s === 'Not yet recruiting',
  ongoing: (s) => s === 'Recruiting' || s === 'Not yet recruiting',
  ended: (s) => /completed|stopped/i.test(s),
};

/** One record of the register, in this service's own field names. */
function record({ trial: t, sponsor }, today) {
  const p = t.participants ?? {};
  const ivs = t.interventions?.intervention ?? [];
  const phaseText = [...new Set(ivs.map((i) => txt(i.phase)).filter(Boolean))].join('; ') || null;
  const id = `ISRCTN${txt(t.isrctn)}`;
  return {
    registry: 'ISRCTN',
    id,
    title: txt(t.trialDescription?.title),
    sponsor: (Array.isArray(sponsor) ? sponsor : [sponsor]).map((x) => txt(x?.organisation)).filter(Boolean).join('; ') || null,
    condition: (t.conditions?.condition ?? []).map((c) => txt(c.description)).filter(Boolean).join('; ') || null,
    phase: phaseText,
    phases: phasesIn(phaseText ?? ''),
    status: statusOf(p, today),
    countries: [...new Set((p.recruitmentCountries?.country ?? []).map(txt).filter(Boolean))],
    design: txt(t.trialDesign?.secondaryStudyDesign) || txt(t.trialDesign?.primaryStudyDesign),
    interventions: ivs.map((i) => txt(i.drugNames) || txt(i.interventionType)).filter(Boolean).join('; ') || null,
    enrolment: Number(txt(p.totalFinalEnrolment)) || Number(txt(p.targetEnrolment)) || null,
    recruitment_start: day(p.recruitmentStart),
    recruitment_end: day(p.recruitmentEnd),
    overall_end: day(t.trialDesign?.overallEndDate),
    eudract: txt(t.externalRefs?.eudraCTNumber) || null,
    nct: txt(t.externalRefs?.clinicalTrialsGovNumber) || null,
    last_updated: day(t['@lastUpdated']),
    url: `https://www.isrctn.com/${id}`,
  };
}

/** The record of one trial by its ISRCTN number, or null when the register has none. */
export async function isrctnByNumber(id) {
  const digits = id.replace(/\D/g, '');
  const doc = await cached(`isrctnid|${digits}`, 30 * 60_000, async () =>
    xml.parse(await getText(SOURCE, `https://www.isrctn.com/api/query/format/default?q=ISRCTN${digits}&limit=10`, { timeoutMs: 12000 })));
  const hit = (doc.allTrials?.fullTrial ?? []).find((f) => txt(f.trial?.isrctn) === digits);
  return hit ? record(hit, new Date().toISOString().slice(0, 10)) : null;
}

export async function isrctnTrials({ term, countries = [], phases = [], status = null }) {
  const today = new Date().toISOString().slice(0, 10);
  const words = term.replace(/["()]/g, ' ').trim();
  const ask = (q) => cached(`isrctn|${q.toLowerCase()}`, 30 * 60_000, async () =>
    xml.parse(await getText(SOURCE, `https://www.isrctn.com/api/query/format/default?q=${encodeURIComponent(q)}&limit=${LIMIT}`, { timeoutMs: 15000 })),
  );
  // Match the condition and intervention fields; a full-text match also hits trials that only
  // mention the term in passing (an empagliflozin trial in Duchenne for "type 2 diabetes").
  // Country filter on the server (recruitmentCountry), so only relevant records travel.
  const named = countries.filter((c) => c !== '*EU').flatMap((c) => (c === 'United Kingdom' ? ['United Kingdom', 'England', 'Scotland', 'Wales', 'Northern Ireland'] : c === 'Czechia' ? ['Czechia', 'Czech Republic'] : [c]));
  const where = named.length ? ` AND (${named.map((c) => `recruitmentCountry:"${c}"`).join(' OR ')})` : '';
  let docs = await Promise.all([ask(`condition:"${words}"${where}`), ask(`intervention:"${words}"${where}`)]);
  let matchedBy = 'condition or intervention';
  if (docs.every((d) => !Number(d.allTrials?.['@totalCount']))) {
    docs = [await ask(`"${words}"${where}`)];
    matchedBy = 'full text';
  }
  const total = Math.max(...docs.map((d) => Number(d.allTrials?.['@totalCount'] ?? 0)));
  const fetched = docs.reduce((n, d) => n + (d.allTrials?.fullTrial?.length ?? 0), 0);
  const seen = new Set();
  const all = docs.flatMap((d) => d.allTrials?.fullTrial ?? []).filter(({ trial: t }) => !seen.has(txt(t.isrctn)) && seen.add(txt(t.isrctn)));
  let trials = all.map((f) => record(f, today));
  if (countries.length) trials = trials.filter((t) => t.countries.some((c) => countryMatches(c, countries)));
  if (phases.length) trials = trials.filter((t) => t.phases.some((ph) => phases.includes(ph)));
  if (status && STATUS_OK[status]) trials = trials.filter((t) => STATUS_OK[status](t.status));
  trials.sort((a, b) => String(b.last_updated).localeCompare(String(a.last_updated)));
  return { trials, register_total: total, matched_by: matchedBy, truncated: docs.some((d) => Number(d.allTrials?.['@totalCount'] ?? 0) > LIMIT), fetched, limit: LIMIT };
}
