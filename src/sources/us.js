// US side: RxNorm (NLM RxNav) to resolve a brand or ingredient, and the FDA structured product
// label (openFDA drug/label, the same SPL documents DailyMed publishes).
import { cached, getJson } from '../http.js';

/** RxNorm ingredient(s) and US brand names for a name. */
export async function rxnorm(name) {
  return cached(`rx|${name.toLowerCase()}`, 24 * 3600_000, async () => {
    const q = encodeURIComponent(name);
    const approx = await getJson('RxNorm', `https://rxnav.nlm.nih.gov/REST/rxcui.json?name=${q}&search=2`);
    const rxcui = approx.idGroup?.rxnormId?.[0];
    if (!rxcui) return null;
    const rel = await getJson('RxNorm', `https://rxnav.nlm.nih.gov/REST/rxcui/${rxcui}/related.json?tty=IN+BN+MIN`);
    const groups = rel.relatedGroup?.conceptGroup ?? [];
    const names = (tty) => groups.filter((g) => g.tty === tty).flatMap((g) => (g.conceptProperties ?? []).map((c) => c.name));
    return { rxcui, ingredients: [...names('IN'), ...names('MIN')], brands: names('BN') };
  });
}

const FDA_SECTIONS = {
  indications: 'indications_and_usage',
  contraindications: 'contraindications',
  warnings: ['boxed_warning', 'warnings_and_cautions', 'warnings'],
  boxed_warning: 'boxed_warning',
  posology: 'dosage_and_administration',
  interactions: 'drug_interactions',
  pregnancy: 'pregnancy',
  adverse_reactions: 'adverse_reactions',
};

const REPACKAGER = /repack|a-s medication|proficient rx|bryant ranch|nucare|quality care|direct[_ ]?rx|pd-rx|henry schein|preferred pharmaceuticals|lake erie|northwind|asclemed|medsource|aphena|rebel distributors|stat rx|unit dose services|denton pharma|golden state medical|medvantx|safecor|major pharmaceuticals|cardinal health/i;

const first = (v) => (Array.isArray(v) ? v[0] : v) ?? null;
const ymd = (s) => (s && /^\d{8}$/.test(s) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6)}` : s ?? null);

/** The most recent FDA label for a brand (or, failing that, a generic name). */
export async function fdaLabel(name, wanted) {
  const raw = await cached(`fda|${name.toLowerCase()}`, 12 * 3600_000, async () => {
    const quoted = encodeURIComponent(`"${name}"`);
    for (const field of ['openfda.brand_name', 'openfda.generic_name']) {
      const res = await getJson('openFDA', `https://api.fda.gov/drug/label.json?search=${field}:${quoted}&sort=effective_time:desc&limit=25`, { allow404: true });
      const labels = res?.results ?? [];
      if (!labels.length) continue;
      // Repackagers republish the maker's label under their own name, often later; prefer the maker's.
      const own = labels.filter((l) => !REPACKAGER.test(first(l.openfda?.manufacturer_name) ?? ''));
      return { ...(own[0] ?? labels[0]), _matched_on: field };
    }
    return null;
  });
  if (!raw) return null;
  const sections = {};
  for (const key of wanted) {
    const f = FDA_SECTIONS[key];
    if (!f) continue;
    const fields = Array.isArray(f) ? f : [f];
    const parts = fields.map((x) => first(raw[x])).filter(Boolean);
    sections[key] = parts.length ? parts.join('\n\n').replace(/\s+/g, ' ').slice(0, 3000) : null;
  }
  return {
    brand: first(raw.openfda?.brand_name),
    generic: first(raw.openfda?.generic_name),
    manufacturer: first(raw.openfda?.manufacturer_name),
    application_number: first(raw.openfda?.application_number),
    route: first(raw.openfda?.route),
    set_id: raw.set_id,
    label_effective: ymd(raw.effective_time),
    matched_on: raw._matched_on,
    sections,
    url: `https://dailymed.nlm.nih.gov/dailymed/lookup.cfm?setid=${raw.set_id}`,
  };
}
