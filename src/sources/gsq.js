// Mines and mineral occurrences recorded by the Geological Survey of Queensland (MINOCC), read from the
// Queensland Government's public map server, whose robots rules allow it. Each site has a number.
import { cached, getJson } from '../http.js';

const MAP = 'https://spatial-gis.information.qld.gov.au/arcgis/rest/services/GeoscientificInformation/MiningResources/MapServer';
const LAYERS = [[14, 'Operating mine'], [15, 'Care and maintenance'], [16, 'Historical workings'], [17, 'Mineral occurrence']];
const link = (layer, no, f = 'html') => `${MAP}/${layer}/query?where=site_no%3D${no}&outFields=*&returnGeometry=false&f=${f}`;

/** The site number a question names, or null when it is not on this register. */
export function gsqSite(question) {
  const q = String(question);
  if (!/\b(?:GSQ|MINOCC|Geological Survey of Queensland|Queensland)\b/.test(q)) return null;
  return q.match(/\b(?:GSQ|MINOCC|mine(?:ral occurrence)?)?\s*site\s*(?:no\.?|number|id|#)?\s*:?\s*#?(\d{2,7})\b/i)?.[1] ?? null;
}

export const siteRecord = (no) => cached(`gsq|${no}`, 24 * 3600_000, async () => {
  const all = await Promise.all(LAYERS.map(async ([id, name]) => {
    const j = await getJson('Geological Survey of Queensland', link(id, no, 'json'), { timeoutMs: 12000 });
    if (j.error) throw new Error(`layer ${id}: ${j.error.message}`);
    return (j.features ?? []).map((f) => ({ ...f.attributes, layer: name, url: link(id, no) }));
  }));
  return all.flat()[0] ?? null;
});

const plain = (s) => String(s ?? '').trim().toLowerCase();
const METAL = { au: 'gold', ag: 'silver', cu: 'copper', pb: 'lead', zn: 'zinc', sn: 'tin', w: 'tungsten', fe: 'iron', mn: 'manganese', sb: 'antimony', bi: 'bismuth', mo: 'molybdenum', u: 'uranium', ni: 'nickel', co: 'cobalt', as: 'arsenic' };
const SIZE = { vs: 'very small', s: 'small', m: 'medium', l: 'large', vl: 'very large' };
/** "Au(vs), Ag" in words. */
export const metals = (s) => String(s ?? '').split(/\s*[,;]\s*/).filter(Boolean).map((x) => { const m = x.match(/^([A-Za-z]+)(?:\((\w+)\))?$/); return m ? `${METAL[m[1].toLowerCase()] ?? m[1]}${m[2] ? ` (${SIZE[m[2].toLowerCase()] ?? m[2]})` : ''}` : x; }).join(', ');

/** What the record says, in words; an amount produced is said to be missing, not guessed. */
export function sayRecord(r, question) {
  const day = r.date_current ? new Date(r.date_current).toISOString().slice(0, 10) : null;
  const size = r.main_occur_size ? `${plain(r.main_occur_size)}${r.main_occur_size_def ? ` (${plain(r.main_occur_size_def)})` : ''}` : null;
  const main = plain(r.main_commodity), out = [];
  out.push(`The Geological Survey of Queensland records site ${r.site_no} as "${r.occur_name}", ${r.mine_status ? `status ${plain(r.mine_status)}` : plain(r.site_type)}${r.site_locality ? `, located ${r.site_locality.replace(/\b[A-Z]{4,}\b/g, (w) => w[0] + w.slice(1).toLowerCase()).replace(/\bKM\b/g, 'km').replace(/\bOF\b/g, 'of')}` : ''}.`);
  if (main) out.push(`Its main commodity is ${main}${size ? `, and the size class of the ${main} occurrence is ${size}` : ''}.${r.all_commodities ? ` All commodities listed: ${metals(r.all_commodities)}.` : ''}`);
  if (/\b(?:produc\w+|output|yield\w*|ounces?|tonnes?|kilograms?|kg)\b/i.test(question)) out.push(`This public record gives no produced amount or years of production: the size class describes the occurrence and is not a production figure, so none is stated here.`);
  if (r.latitude) out.push(`Position: ${r.latitude}, ${r.longitude} (GDA94), ${r.sheet_100_name ? `${r.sheet_100_name.replace(/\b[A-Z]{2,}\b/g, (w) => w[0] + w.slice(1).toLowerCase())} 1:100,000 sheet (${r.sheet_100_no})` : ''}.`);
  return `${out.join(' ')} Source: MINOCC, layer "${r.layer}", site no. ${r.site_no}${day ? `, record current to ${day}` : ''}, Queensland Government: ${r.url}`;
}

export async function gsqAnswer(question) {
  const no = gsqSite(question);
  if (!no) return null;
  const r = await siteRecord(no);
  if (!r) return null;
  return { answer: sayRecord(r, question), source_count: 1, sources: [r.url], brief: `GSQ site ${no}: ${r.occur_name}, ${plain(r.main_commodity)}, ${plain(r.main_occur_size)}`.slice(0, 80), parsed: null, as_of: new Date().toISOString().slice(0, 10), ctis: null, isrctn: null };
}
