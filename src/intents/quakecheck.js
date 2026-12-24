// Claims about dated earthquakes ("The earthquake of 19 December 2007 (207 km WSW of Adak, Alaska)
// released more energy than the one of 16 March 2014 (63 km WNW of Iquique, Chile)"), checked against
// the USGS earthquake catalogue: each event's magnitude, depth and place.
import { cached, clip, getJson } from '../http.js';

export const QUAKE_CLAIM = /\b(?:earthquakes?|quakes?|seismic event)\b/i;

const MONTHS = 'january february march april may june july august september october november december'.split(' ');
const MON = MONTHS.map((m) => `${m}|${m.slice(0, 3)}`).join('|');
const DATE = new RegExp(`\\b(?:(\\d{4})-(\\d{2})-(\\d{2})|(\\d{1,2})(?:st|nd|rd|th)?\\s+(${MON})\\.?,?\\s+(\\d{4})|(${MON})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4}))\\b(?:\\s*\\(([^)]{3,80})\\))?`, 'gi');
const monthNo = (m) => String(MONTHS.findIndex((x) => x.startsWith(m.toLowerCase().slice(0, 3))) + 1).padStart(2, '0');

/** The dated events a claim names, in order: { date, place }. */
export function quakeDates(claim) {
  return [...claim.matchAll(DATE)].map((m) => ({
    date: m[1] ? `${m[1]}-${m[2]}-${m[3]}` : m[4] ? `${m[6]}-${monthNo(m[5])}-${m[4].padStart(2, '0')}` : `${m[9]}-${monthNo(m[7])}-${m[8].padStart(2, '0')}`,
    place: m[10] ?? null,
  }));
}

const API = 'https://earthquake.usgs.gov/fdsnws/event/1/query';
const placeWords = (s) => (String(s ?? '').toLowerCase().match(/\p{L}{4,}/gu) ?? []).filter((w) => !/^(?:earthquake|magnitude|coast|near|region|south|north|east|west|southern|northern|eastern|western|than|that|released|energy)$/.test(w));

/** The catalogue's event on that UTC day that fits the place words, else (no place given) the largest. */
export async function findQuake({ date, place }, claim = '') {
  const next = new Date(Date.parse(`${date}T00:00:00Z`) + 864e5).toISOString().slice(0, 10);
  const rows = await cached(`usgs|${date}`, 24 * 3600_000, async () => (await getJson('USGS', `${API}?format=geojson&starttime=${date}&endtime=${next}&minmagnitude=4&orderby=magnitude&limit=300`, { timeoutMs: 9000 })).features ?? []);
  const pick = (ws) => rows.map((f) => ({ f, n: placeWords(f.properties.place).filter((w) => ws.includes(w)).length })).filter((x) => x.n).sort((a, b) => b.n - a.n || b.f.properties.mag - a.f.properties.mag)[0]?.f;
  const exact = place && rows.find((f) => f.properties.place?.toLowerCase() === place.trim().toLowerCase());
  const f = exact || pick(placeWords(place ?? claim)) || (place ? null : rows[0]);
  if (!f) return null;
  return { date, mag: f.properties.mag, type: f.properties.magType, place: f.properties.place, depth: f.geometry?.coordinates?.[2] ?? null, url: f.properties.url };
}

const REL = [
  { re: /\b(?:(?:releas\w+|had|with)\s+(?:far |much )?more\s+energy|stronger|larger|bigger|more powerful|more energetic|(?:higher|greater)(?:\s+in)?\s+magnitude|greater energy)\b/i, key: 'mag', sign: 1 },
  { re: /\b(?:(?:releas\w+|had|with)\s+(?:far |much )?less\s+energy|weaker|smaller|less powerful|less energetic|lower(?:\s+in)?\s+magnitude)\b/i, key: 'mag', sign: -1 },
  { re: /\bdeeper\b/i, key: 'depth', sign: 1 },
  { re: /\bshallower\b/i, key: 'depth', sign: -1 },
];
const say = (q) => `${q.place ?? 'place not stated'}, ${q.date}: magnitude ${q.mag}${q.type ? ` (${q.type})` : ''}${q.depth == null ? '' : `, depth ${Math.round(q.depth * 10) / 10} km`}`;

/** A verdict; or an Unverified answer carrying the catalogue's facts for the model to judge; or null. */
export async function quakeCheck(claim) {
  const named = quakeDates(claim);
  if (!named.length || named.length > 4) return null;
  const quakes = await Promise.all(named.map((n) => findQuake(n, named.length === 1 ? claim : '')));
  if (quakes.some((q) => !q)) return null;
  const facts = `USGS earthquake catalogue: ${quakes.map(say).join('; ')}.`;
  const sources = quakes.map((q) => q.url);
  const out = (verdict, lead) => {
    const reasoning = `${lead} ${facts}`;
    return { claim, verdict, brief: clip(`${verdict}: ${lead}`, 80), answer: `${verdict}. ${reasoning}`, reasoning, sources, noRewrite: true };
  };
  const negated = /\b(?:not|never|didn't|wasn't|no)\b/i.test(claim);
  const rels = REL.filter((r) => r.re.test(claim));
  if (quakes.length === 2 && rels.length === 1 && !negated && /\bthan\b/i.test(claim) && !/\d(?:\.\d+)?\s*(?:times|x)\b|\btwice\b/i.test(claim)) {
    const { key, sign } = rels[0];
    const [a, b] = quakes;
    // a subject named after "than" ("Compared with B, A ...") would swap the order: leave that to the model
    const between = claim.toLowerCase().indexOf('than') > claim.search(/\d{4}/);
    if (between && a[key] != null && b[key] != null && a[key] !== b[key]) {
      const holds = (a[key] - b[key]) * sign > 0;
      const [hi, lo] = a[key] > b[key] ? [a, b] : [b, a];
      const short = (q) => `the ${q.date} earthquake (${q.place})`;
      const lead = key === 'mag'
        ? `The claim is ${holds ? 'true' : 'false'}: ${short(hi)} was the larger, magnitude ${hi.mag} against ${lo.mag} for ${short(lo)}. Radiated energy grows about 10^1.5 (32-fold) per unit of magnitude, so it released roughly ${Number((10 ** (1.5 * (hi.mag - lo.mag))).toPrecision(2))} times as much energy.`
        : `The claim is ${holds ? 'true' : 'false'}: ${short(hi)} was the deeper, at ${hi.depth} km against ${lo.depth} km for ${short(lo)}.`;
      return out(holds ? 'True' : 'False', lead);
    }
  }
  const r = out('Unverified', 'The catalogue records the events named as follows, but the claim goes beyond a simple comparison of them.');
  return { ...r, noRewrite: false };
}
