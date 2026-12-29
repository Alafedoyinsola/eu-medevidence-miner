// WHO Global Health Observatory (OData API): the World Health Organization's own national and global
// figures on disease, deaths, vaccination and care. Keyless.
import { cached, getJson } from '../http.js';
import { wbCountries, wbSeries } from './worldbank.js';

const API = 'https://ghoapi.azureedge.net/api';

// what a question names, and the indicators that state it, the most asked-for first
const TOPICS = [
  [/\bmalaria\b/i, ['MALARIA_EST_CASES', 'MALARIA_EST_DEATHS', 'MALARIA_EST_INCIDENCE', 'MALARIA_EST_MORTALITY']],
  [/\b(?:tuberculosis|TB)\b/, ['TB_e_inc_num', 'MDG_0000000020', 'TB_c_newinc', 'TB_e_mort_exc_tbhiv_num']],
  [/\b(?:HIV|AIDS)\b/, ['HIV_0000000001', 'HIV_0000000026', 'HIV_0000000006']],
  [/\bmaternal (?:mortality|deaths?)\b/i, ['MDG_0000000026']],
  [/\b(?:under[- ](?:five|5)|child) (?:mortality|deaths?)\b/i, ['MDG_0000000007']],
  [/\binfant (?:mortality|deaths?)\b/i, ['MDG_0000000001']],
  [/\bneonatal (?:mortality|deaths?)\b/i, ['WHOSIS_000003']],
  [/\blife expectancy\b/i, ['WHOSIS_000001', 'WHOSIS_000002']],
  [/\bmeasles\b/i, ['WHS3_62', 'WHS8_110']],
  [/\bdiphtheria\b/i, ['WHS3_41', 'WHS4_100']],
  [/\bsuicides?\b/i, ['SDGSUICIDE']],
  [/\bobes(?:e|ity)\b/i, ['NCD_BMI_30A', 'NCD_BMI_30C']],
  [/\b(?:hypertension|high blood pressure)\b/i, ['NCD_HYP_PREVALENCE_A']],
  [/\b(?:tobacco|smok(?:ing|ers?))\b/i, ['M_Est_tob_curr_std']],
  [/\balcohol consumption\b/i, ['SA_0000001688']],
  [/\b(?:road (?:traffic )?|traffic )(?:deaths?|fatalit\w+|injur\w+)\b/i, ['RS_198']],
  [/\b(?:doctors|physicians)\b/i, ['HWF_0001']],
  [/\bnurses\b/i, ['HWF_0006']],
];
const COPIES = { MDG_0000000020: 'SH.TBS.INCD' };
const MEASURE = /\b(?:cases?|deaths?|incidence|prevalence|rates?|burden|estimat\w+|statistics|figures|data|numbers?|how many|how common|mortality|coverage|expectancy|infections?|consumption|per (?:capita|100|1,?000|10,?000)|per ?cent|living with|die[sd]?|kill(?:s|ed)?|doctors|nurses|physicians)\b|%/i;
// studies of a treatment are not answered by a national count
const OTHER = /\b(?:trials?|efficacy|treatments?|drugs?|therap(?:y|ies)|vaccines? (?:work|efficacy|safety)|mechanisms?|genes?|symptoms?)\b/i;
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The places named in a text, [{ id, name }]: up to three, a longer name before one inside it. */
export function placesIn(text, countries) {
  let left = ` ${String(text).toLowerCase()} `;
  const out = [];
  if (/\bafrican region\b/.test(left)) { out.push({ id: 'AFR', name: 'WHO African Region' }); left = left.replace(/\bafrican region\b/g, ' '); }
  const names = countries.flatMap((c) => c.names.map((n) => ({ id: c.id, name: c.name, n }))).sort((a, b) => b.n.length - a.n.length);
  for (const c of names) {
    if (c.id === 'WLD') continue;
    const re = new RegExp(`(?<![\\p{L}])${esc(c.n)}(?![\\p{L}])`, 'u');
    const at = left.search(re);
    if (at < 0) continue;
    left = left.replace(new RegExp(re.source, 'gu'), (m) => ' '.repeat(m.length));
    if (!out.some((x) => x.id === c.id)) out.push({ id: c.id, name: c.name, at });
  }
  out.sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
  if (/\b(?:global(?:ly)?|worldwide|(?:in|across|around) the world)\b/.test(left)) out.push({ id: 'GLOBAL', name: 'the world' });
  return out.slice(0, 3).map(({ id, name }) => ({ id, name }));
}

/** The indicators a question or claim asks for, or null. */
export function whoIndicators(text) {
  const t = String(text);
  if (!MEASURE.test(t) || OTHER.test(t)) return null;
  const codes = TOPICS.filter(([re]) => re.test(t)).flatMap(([, c]) => c).slice(0, 4);
  return codes.length ? codes : null;
}

const spaced = (v) => String(v).replace(/(\d)[ \u00a0](?=\d{3}(?!\d))/g, '$1,').replace(/\s*-\s*/g, ' to ').replace(/\[/g, '(range ').replace(/\]/g, ')');

/** { year: value } for the whole population; empty when the rows cannot be told apart. */
export function yearly(rows, now = new Date().getUTCFullYear()) {
  const whole = rows.filter((r) => r.Value && r.NumericValue != null && r.TimeDim <= now && !/^SEX_(?:MLE|FMLE)$/.test(r.Dim1 ?? '') && (!r.Dim3 || /_TOTL$/.test(r.Dim3)));
  const out = {};
  // some years are also given by age group: the row for all ages is the one meant
  const twice = new Set();
  const all = (r) => /(?:YEARSALL|_TOTAL)$/.test(r.Dim2 ?? '');
  for (const r of [...whole].sort((a, b) => all(b) - all(a))) {
    if (!out[r.TimeDim]) out[r.TimeDim] = { r, v: spaced(r.Value) };
    else if (!all(out[r.TimeDim].r) || all(r)) twice.add(String(r.TimeDim));
  }
  return Object.fromEntries(Object.entries(out).filter(([y]) => !twice.has(y)).map(([y, x]) => [y, x.v]));
}

// the World Bank's list knows the everyday names; the WHO's own stands in when that service is down
const countries = () => wbCountries().catch(() => cached('who|countries', 7 * 24 * 3600_000, async () => (await getJson('WHO', `${API}/DIMENSION/COUNTRY/DimensionValues`, { timeoutMs: 7000 })).value
  .map((c) => ({ id: c.Code, name: c.Title, names: [...new Set([c.Title.toLowerCase(), c.Title.toLowerCase().replace(/\s*\(.*\)$/, ''), c.Title.toLowerCase().replace(/ of .*$/, '')])] }))));

async function series(code, place) {
  return cached(`who|${code}|${place}`, 24 * 3600_000, async () => {
    const [name, r] = await Promise.all([
      cached(`whon|${code}`, 7 * 24 * 3600_000, async () => (await getJson('WHO', `${API}/Indicator?$filter=${encodeURIComponent(`IndicatorCode eq '${code}'`)}`, { timeoutMs: 7000 })).value?.[0]?.IndicatorName ?? null),
      getJson('WHO', `${API}/${code}?$filter=${encodeURIComponent(`SpatialDim eq '${place}'`)}`, { timeoutMs: 7000 }),
    ]);
    const values = yearly(r.value ?? []);
    // the WHO's own service leaves some countries out of a series that the World Bank republishes in full
    const copy = !Object.keys(values).length && COPIES[code] && /^[A-Z]{3}$/.test(place) ? await wbSeries(place, COPIES[code], 2000, new Date().getUTCFullYear()).catch(() => null) : null;
    return copy && Object.keys(copy.values).length ? { name: `${copy.name} (as republished by the World Bank)`, values: copy.values } : { name, values };
  });
}

/** Passages with the WHO's own figures for the places and measures a text names; [] when it names none. */
export async function whoFigures(text) {
  const codes = whoIndicators(text);
  if (!codes) return [];
  const places = placesIn(text, await countries());
  if (!places.length && /\bWHO\b|\bWorld Health Organi[sz]ation\b|\bhow many\b/.test(text)) places.push({ id: 'GLOBAL', name: 'the world' });
  const asked = (String(text).match(/\b(?:19[89]\d|20\d\d)\b/g) ?? []);
  const all = await Promise.all(places.map(async (p) => {
    const got = (await Promise.all(codes.map((c) => series(c, p.id).then((s) => ({ ...s, code: c })).catch((err) => { console.error(`WHO failed: ${err.message}`); return null; })))).filter((s) => s?.name && Object.keys(s.values).length);
    if (!got.length) return null;
    const lines = got.map((s) => {
      const ys = Object.keys(s.values).sort();
      const last = ys.at(-1);
      const pick = [...new Set([...asked.filter((y) => s.values[y]), ...ys.filter((y) => y % 5 === 0 && y >= 1990), ys[0]])].filter((y) => y !== last).sort().reverse();
      return `${s.name}: ${s.values[last]} in ${last}, the latest year published${pick.length ? `; earlier years: ${pick.map((y) => `${y}: ${s.values[y]}`).join('; ')}` : ''}.`;
    });
    return { title: `World Health Organization, Global Health Observatory: figures for ${p.name}`, url: `${API}/${got[0].code}?$filter=${encodeURIComponent(`SpatialDim eq '${p.id}'`)}`, text: `Official WHO figures for ${p.name}. ${lines.join(' ')}`, figures: true };
  }));
  return all.filter(Boolean);
}
