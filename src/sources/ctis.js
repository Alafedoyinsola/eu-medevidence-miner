// EU Clinical Trials Information System (CTIS), the EU register under Regulation 536/2014.
// Public, keyless: POST /ctis-public-api/search. Covers EU/EEA trials authorised since 2023
// and trials transitioned from EudraCT. Not the UK or Switzerland.
import { cached, getJson } from '../http.js';
import { phasesIn } from '../parse.js';

const BASE = 'https://euclinicaltrials.eu/ctis-public-api';
const SOURCE = 'EU CTIS';

// ISO 3166 numeric codes, the `msc` filter CTIS takes
const ISO_NUM = {
  Austria: 40, Belgium: 56, Bulgaria: 100, Croatia: 191, Cyprus: 196, Czechia: 203, Denmark: 208,
  Estonia: 233, Finland: 246, France: 250, Germany: 276, Greece: 300, Hungary: 348, Iceland: 352,
  Ireland: 372, Italy: 380, Latvia: 428, Liechtenstein: 438, Lithuania: 440, Luxembourg: 442,
  Malta: 470, Netherlands: 528, Norway: 578, Poland: 616, Portugal: 620, Romania: 642,
  Slovakia: 703, Slovenia: 705, Spain: 724, Sweden: 752,
};

// Overall trial status codes in search results. Each was checked against the trial record:
// 1 = under evaluation; 2 = authorised, recruitment not started; 3 = authorised and started in a member state,
// recruitment not started; 4 = recruitment started; 5 = recruitment end dates recorded;
// 6 = halted; 8 = ended; 11 = not authorised.
const STATUS = {
  1: 'Under evaluation',
  2:'Authorised, recruitment pending',
  3: 'Ongoing, recruitment pending',
  4: 'Ongoing, recruiting',
  5: 'Ongoing, recruitment ended',
  6: 'Temporarily halted',
  8: 'Ended',
  11: 'Not authorised',
};
const STATUS_FILTER = { recruiting: [4], pending: [2, 3], ongoing: [3, 4, 5], ended: [8] };

const ddmmyyyy = (s) => {
  const m = String(s ?? '').match(/(\d{2})\/(\d{2})\/(\d{4})/);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
};

async function page(criteria, n, timeoutMs) {
  const body = JSON.stringify({ pagination: { page: n, size: 100 }, sort: { property: 'decisionDate', direction: 'DESC' }, searchCriteria: criteria });
  return getJson(SOURCE, `${BASE}/search`, { method: 'POST', body, headers: { 'content-type': 'application/json' }, timeoutMs });
}

/**
 * First page (most recent decisions first), then further pages in parallel. A later page that is
 * slow or fails is dropped and the result marked truncated, rather than failing the whole answer.
 */
async function search(criteria, maxPages) {
  const first = await page(criteria, 1, 15000);
  const total = first.pagination?.totalRecords ?? 0;
  const pages = Math.min(maxPages, first.pagination?.totalPages ?? 1);
  const rest = await Promise.allSettled(Array.from({ length: Math.max(0, pages - 1) }, (_, i) => page(criteria, i + 2, 8000)));
  const rows = [first, ...rest.filter((r) => r.status === 'fulfilled').map((r) => r.value)].flatMap((r) => r.data ?? []);
  return { rows, total };
}

/** One CTIS search row as a trial record. */
function toTrial(r) {
  return {
    registry: 'EU CTIS',
    id: r.ctNumber,
    title: r.ctTitle,
    short_title: r.shortTitle || null,
    condition: r.conditions || null,
    phase: r.trialPhase || null,
    phases: phasesIn(r.trialPhase),
    status: STATUS[r.ctStatus] ?? `CTIS status code ${r.ctStatus}`,
    countries: (r.trialCountries ?? []).map((c) => String(c).split(':')[0]),
    sponsor: r.sponsor || null,
    sponsor_type: r.sponsorType || null,
    products: r.product ? [...new Set(String(r.product).split(/,\s*/))].slice(0, 6).join(', ') : null,
    enrolment: r.totalNumberEnrolled ? Number(r.totalNumberEnrolled) : null,
    primary_endpoint: r.primaryEndPoint || null,
    age_groups: r.ageGroup || null,
    decision_date: ddmmyyyy(r.decisionDateOverall),
    start_date_eu: ddmmyyyy(r.startDateEU),
    last_updated: ddmmyyyy(r.lastUpdated),
    results_posted: r.resultsFirstReceived === 'Yes',
    url: `https://euclinicaltrials.eu/search-for-clinical-trials/?lang=en&EUCT=${r.ctNumber}`,
    // per member state: trial status there and the date it was authorised
    country_status: Object.fromEntries((r.trialCountries ?? []).map((c) => String(c).split(':')).map(([n, k]) => [n, STATUS[k] ?? (k ? `CTIS status code ${k}` : null)])),
    country_decisions: Object.fromEntries([...String(r.decisionDate ?? '').matchAll(/\b([A-Z]{2}):\s*(\d{2}\/\d{2}\/\d{4})/g)].map((m) => [m[1], ddmmyyyy(m[2])])),
    end_date_eu: ddmmyyyy(r.endDateEU),
  };
}

/**
 * Trials whose medical condition or investigational product matches `term`, with a site in one of
 * `countries` (CTIS names; empty or "*EU" = any), filtered to `phases` (numbers) and `status`.
 */
export async function ctisTrials({ term, countries = [], phases = [], status = null }) {
  const msc = countries.map((c) => ISO_NUM[c]).filter(Boolean);
  const base = {};
  if (msc.length) base.msc = msc;
  if (status && STATUS_FILTER[status]) base.status = STATUS_FILTER[status];
  const key = `ctis|${term.toLowerCase()}|${msc.join(',')}|${status}`;
  const { byCondition, byProduct } = await cached(key, 30 * 60_000, async () => {
    const [byCondition, byProduct] = await Promise.all([
      search({ ...base, medicalCondition: term }, 2),
      search({ ...base, productName: term }, 1),
    ]);
    return { byCondition, byProduct };
  });
  const seen = new Map();
  for (const r of [...byCondition.rows, ...byProduct.rows]) if (!seen.has(r.ctNumber)) seen.set(r.ctNumber, r);
  let trials = [...seen.values()].map(toTrial);
  if (phases.length) trials = trials.filter((t) => t.phases.some((p) => phases.includes(p)));
  return {
    trials,
    // what the register itself counts before our phase filter
    register_total: Math.max(byCondition.total, byProduct.total),
    read: seen.size,
    truncated: byCondition.rows.length < byCondition.total || byProduct.rows.length < byProduct.total,
  };
}

/** EU trial numbers as CTIS writes them (2024-515539-31-00). */
export const EUCT_RE = /\b(?:19|20)\d{2}-\d{6}-\d{2}-\d{2}\b/g;

/** The CTIS records for named EU trial numbers; a number CTIS does not hold is left out. */
export async function ctisByNumber(ids) {
  const read = await Promise.all(ids.map((id) => cached(`ctisnum|${id}`, 30 * 60_000, () => page({ number: id }, 1, 15000))));
  return read.flatMap((r, k) => (r.data ?? []).filter((row) => row.ctNumber === ids[k]).slice(0, 1)).map(toTrial);
}
