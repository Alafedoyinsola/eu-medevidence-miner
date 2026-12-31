// Questions about the trial registers themselves, naming places or phases but no condition ("compare
// registry coverage for multi-country Phase II/III studies in Germany and the UK in 2026"): how many
// such trials each register holds, counted by the register, and what each one covers.
import { cached, clip, getJson, getText } from '../http.js';
import { COUNTRIES, NON_CTIS } from '../parse.js';
import { ISO_NUM } from '../sources/ctis.js';

const GENERIC = /\b(?:multi|multi-?country|multi-?national|multi-?cent(?:re|er)|international|cross-?border|country|countries|national|public(?:ly)?|clinical|registr(?:y|ies)|registers?|registration|coverage|cover(?:s|ed|ing)?|overlap|completeness|transparency|differ(?:s|ences?)?|compar(?:e|es|ed|ing|ison)|operat(?:e|es|ed|ing)|conduct(?:ed|ing)?|run(?:ning)?|carried|taking|place|held|based|located|available|availability|data(?:bases?)?|information|sources?|records?|listed|across|between|versus|vs|how|many|much|do|does|well|number|numbers|count|counts|there|that|have|has|both|each|within|during|since|as|by|at|to|from|report|overview|summary|summari[sz]e|provide|give|me|european|industry|academic|sponsored|drug|medicines?|human|20\d\d|late|stage|phase|i{1,3}|iv)\b/gi;

/** True when nothing but places, phases and register wording is left of the question's condition. */
export const namesNoCondition = (condition) => !String(condition ?? '').replace(GENERIC, ' ').replace(/[^\p{L}\p{N}]+/gu, '').length;

// CTIS trialPhaseCode values, each checked against the phase text of the records it returns
const CTIS_PHASE = { 1: [1, 2, 3, 7, 8, 9], 2: [4, 7, 8, 9, 10], 3: [5, 10, 11], 4: [6, 11] };
const HOUR = 3600_000;

async function ctisCount(criteria) {
  return cached(`ctisn|${JSON.stringify(criteria)}`, 6 * HOUR, async () => {
    const r = await getJson('EU CTIS', 'https://euclinicaltrials.eu/ctis-public-api/search', { method: 'POST', timeoutMs: 12000, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pagination: { page: 1, size: 1 }, sort: { property: 'decisionDate', direction: 'DESC' }, searchCriteria: criteria }) });
    const n = r.pagination?.totalRecords;
    if (!Number.isInteger(n)) throw new Error('EU CTIS: no count');
    return n;
  });
}
async function isrctnCount(q) {
  return cached(`isrctnn|${q}`, 6 * HOUR, async () => {
    const m = (await getText('ISRCTN', `https://www.isrctn.com/api/query/format/default?limit=1&q=${encodeURIComponent(q)}`, { timeoutMs: 12000 })).match(/totalCount="(\d+)"/);
    if (!m) throw new Error('ISRCTN: no count');
    return Number(m[1]);
  });
}
async function ctgov(advanced) {
  return cached(`ctgn|${advanced}`, 6 * HOUR, async () => {
    const r = await getJson('ClinicalTrials.gov', `https://clinicaltrials.gov/api/v2/studies?countTotal=true&pageSize=1&fields=NCTId&filter.advanced=${encodeURIComponent(advanced)}`, { timeoutMs: 12000 });
    if (!Number.isInteger(r.totalCount)) throw new Error('ClinicalTrials.gov: no count');
    return r.totalCount;
  });
}

const n = (x) => x.toLocaleString('en-US');
const ROMAN = ['', 'I', 'II', 'III', 'IV'];
// ISRCTN records UK sites under the United Kingdom or under a nation
const isPlace = (c) => (c === 'United Kingdom' ? `(${['United Kingdom', 'England', 'Scotland', 'Wales', 'Northern Ireland'].map((x) => `recruitmentCountry:"${x}"`).join(' OR ')})` : `recruitmentCountry:"${c}"`);
const the = (c) => (/^(?:United Kingdom|Netherlands)$/.test(c) ? `the ${c}` : c);
const and = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}` : xs[0]);

/** The answer for `q` (parseTrialQuestion's reading), or null when no register could be counted. */
export async function registerCounts(q) {
  const places = q.countries.filter((c) => c !== '*EU' && COUNTRIES[c]).slice(0, 3);
  if (!places.length) return null;
  const inCtis = places.filter((c) => !NON_CTIS.has(c));
  const outside = places.filter((c) => NON_CTIS.has(c));
  const codes = [...new Set(q.phases.flatMap((p) => CTIS_PHASE[p] ?? []))].sort((a, b) => a - b);
  const ph = codes.length ? { trialPhaseCode: codes } : {};
  const RUNNING = { status: [3, 4, 5] };
  const isPhase = q.phases.length ? ` AND (${[...q.phases.map((p) => `phase:"Phase ${ROMAN[p]}"`), ...q.phases.slice(1).map((p, i) => `phase:"Phase ${ROMAN[q.phases[i]]}/${ROMAN[p]}"`)].join(' OR ')})` : '';
  const isAll = `${places.map(isPlace).join(' AND ')}${isPhase}`;
  const gPhase = q.phases.length ? ` AND (${q.phases.map((p) => `AREA[Phase]PHASE${p}`).join(' OR ')})` : '';
  const gPlace = (cs) => cs.map((c) => `AREA[LocationCountry]"${c}"`).join(' AND ');
  const gRun = ' AND AREA[OverallStatus](RECRUITING OR ACTIVE_NOT_RECRUITING OR ENROLLING_BY_INVITATION)';

  const jobs = {
    ctis: Promise.all(inCtis.map(async (c) => {
      const msc = [ISO_NUM[c]];
      const [all, running, beyond] = await Promise.all([ctisCount({ msc, ...ph }), ctisCount({ msc, ...ph, ...RUNNING }), ctisCount({ msc, ...ph, ...RUNNING, trialRegion: [3] })]);
      return { c, all, running, beyond };
    })),
    isrctn: Promise.all([isrctnCount(isAll), ...places.map((c) => isrctnCount(`${isPlace(c)}${isPhase}`))]),
    ctg: Promise.all([ctgov(gPlace(places) + gPhase), ctgov(gPlace(places) + gPhase + gRun), ...places.map((c) => ctgov(gPlace([c]) + gPhase + gRun))]),
  };
  const [ctis, isr, ctg] = (await Promise.allSettled([jobs.ctis, jobs.isrctn, jobs.ctg])).map((r) => (r.status === 'fulfilled' ? r.value : null));
  if (!(ctis?.length) && !isr && !ctg) return null;

  const today = new Date().toISOString().slice(0, 10);
  const phase = q.phases.length ? `phase ${q.phases.map((p) => ROMAN[p]).join(' or ')} (integrated phases included)` : 'any phase';
  const both = and(places.map(the));
  const multi = places.length > 1;
  const parts = [];
  // the direct answer first: which register covers what
  const lead = [];
  if (multi && ctg) lead.push(`ClinicalTrials.gov has the widest coverage of trials with sites in ${both}: ${n(ctg[0])} ${q.phases.length ? `are ${phase}` : 'in all'}, of which ${n(ctg[1])} are running now (recruiting, enrolling by invitation, or active and no longer recruiting).`);
  else if (ctg) lead.push(`ClinicalTrials.gov lists ${n(ctg[0])} trials with sites in ${both}, ${phase}, of which ${n(ctg[1])} are running now.`);
  if (outside.length && inCtis.length) lead.push(`No single European register covers all of them: EU CTIS holds the trials with sites in ${and(inCtis.map(the))}, but ${and(outside.map(the))} ${outside.length > 1 ? 'are' : 'is'} outside the EU/EEA and not searchable there.`);
  parts.push(`As of ${today}. ${lead.join(' ')}`);
  if (inCtis.length) {
    parts.push(ctis ? `EU CTIS (statutory register for EU/EEA medicine trials since 31 January 2023): ${ctis.map((x) => `${x.c}: ${n(x.all)}${q.phases.length ? ` ${phase.replace(' (integrated phases included)', '')}` : ''} trials, ${n(x.running)} ongoing, of which ${n(x.beyond)} also have sites outside the EU/EEA`).join('; ')}. CTIS leaves out trials that ended under the old Directive (those stay in EudraCT) and studies that are not medicine trials.` : 'EU CTIS could not be read just now.');
  }
  parts.push(isr ? `ISRCTN (UK-based, all study types, voluntary for other countries): ${multi ? `${n(isr[0])} trials recruiting in ${both} together; ` : ''}${places.map((c, k) => `${c} ${n(isr[k + 1])}`).join(', ')}${q.phases.length ? `, same phases` : ''}, whatever their status.` : `ISRCTN (the UK-based register, all study types, voluntary) could not be read just now${places.includes('United Kingdom') ? ', so UK trials registered only there are not counted here' : ''}.`);
  parts.push(ctg ? `ClinicalTrials.gov (US register, open to every country): running now, ${places.map((c, k) => `${c} ${n(ctg[k + 2])}`).join(', ')}${multi ? `; ${both} together ${n(ctg[1])}` : ''}.` : 'ClinicalTrials.gov could not be read just now.');
  parts.push(`How to read this: one trial is often in two or three registers, so the counts must not be added up${outside.length && inCtis.length ? `; to follow a trial running in ${both}, use its ClinicalTrials.gov record for the whole trial and CTIS for the EU documents and per-country status` : ''}. Counts are the registers' own, read live; the registers define status and phase slightly differently.`);
  const sources = [ctg && 'https://clinicaltrials.gov/', ctis?.length && 'https://euclinicaltrials.eu/ctis-public/search', isr && 'https://www.isrctn.com/'].filter(Boolean);
  const failed = [inCtis.length && !ctis && 'EU CTIS', !isr && 'ISRCTN', !ctg && 'ClinicalTrials.gov'].filter(Boolean);
  return {
    answer: parts.join(' '), brief: clip(`Register counts: ${places.map((c) => COUNTRIES[c][0]).join('+')}${ctg ? `, CT.gov ${ctg[1]} running` : ''}`, 80),
    source_count: sources.length, sources, parsed: { ...q, condition: null }, as_of: today, ctis: null, isrctn: null,
    counts: { ctis, isrctn: isr, clinicaltrials_gov: ctg }, partial: failed.length ? `Not read: ${failed.join(', ')}` : undefined,
  };
}
