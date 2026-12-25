// World Bank Open Data (World Development Indicators): yearly national figures. Keyless.
import { cached, getJson } from '../http.js';

const API = 'https://api.worldbank.org/v2';
const ALIASES = { USA: ['united states', 'usa', 'america'], GBR: ['united kingdom', 'britain', 'uk'], RUS: ['russia'], KOR: ['south korea'], PRK: ['north korea'], IRN: ['iran'], EGY: ['egypt'], VEN: ['venezuela'], TUR: ['turkey'], CZE: ['czech republic', 'czechia'], SVK: ['slovakia'], KGZ: ['kyrgyzstan'], LAO: ['laos'], SYR: ['syria'], YEM: ['yemen'], COD: ['democratic republic of the congo', 'dr congo'], COG: ['republic of the congo'], GMB: ['gambia'], BHS: ['bahamas'], CIV: ['ivory coast'], CPV: ['cape verde'], SWZ: ['swaziland'], VNM: ['vietnam'], WLD: ['world', 'worldwide', 'globally'], SSF: ['sub-saharan africa'], EUU: ['european union'] };

/** Countries and regions, [{ id, name, names }], longest name first. */
export async function wbCountries() {
  return cached('wb|countries', 7 * 24 * 3600_000, async () => {
    const r = await getJson('World Bank', `${API}/country?format=json&per_page=400`, { timeoutMs: 9000 });
    return r[1].map((c) => ({ id: c.id, name: c.name.trim(), names: [c.name.trim().toLowerCase(), ...(ALIASES[c.id] ?? [])] }));
  });
}

/** What earlier releases of the World Bank's indicators gave for one country and year: [{ release, value }], oldest first. */
export async function wbReleases(country, indicator, year) {
  return cached(`wba|${country}|${indicator}|${year}`, 7 * 24 * 3600_000, async () => {
    const r = await getJson('World Bank archive', `${API}/sources/57/country/${country}/series/${indicator}/time/YR${year}/version/all/data?format=json&per_page=400`, { timeoutMs: 9000 });
    return (r.source?.data ?? []).filter((x) => x.value != null).map((x) => { const v = x.variable.find((y) => y.concept === 'Version'); return { id: v.id, release: v.value, value: x.value }; }).sort((a, b) => a.id.localeCompare(b.id));
  });
}

/** { name, values: { year: value } } of one indicator for one country between two years. */
export async function wbSeries(country, indicator, from, to) {
  return cached(`wb|${country}|${indicator}|${from}|${to}`, 24 * 3600_000, async () => {
    const r = await getJson('World Bank', `${API}/country/${country}/indicator/${indicator}?format=json&per_page=200&date=${from}:${to}`, { timeoutMs: 9000 });
    const rows = r[1] ?? [];
    return { name: rows[0]?.indicator?.value ?? indicator, updated: r[0]?.lastupdated ?? null, values: Object.fromEntries(rows.filter((x) => x.value != null).map((x) => [x.date, x.value])) };
  });
}
