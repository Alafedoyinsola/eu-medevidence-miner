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
  cautions: ['warnings_and_cautions', 'warnings'],
  posology: 'dosage_and_administration',
  interactions: 'drug_interactions',
  pregnancy: 'pregnancy',
  adverse_reactions: 'adverse_reactions',
};

const REPACKAGER = /repack|advanced rx|a-s medication|proficient rx|bryant ranch|nucare|quality care|direct[_ ]?rx|pd-rx|henry schein|preferred pharmaceuticals|lake erie|northwind|asclemed|medsource|aphena|rebel distributors|stat rx|unit dose services|denton pharma|golden state medical|medvantx|safecor|major pharmaceuticals|cardinal health|unit dose solutions|qpharma|medical park pharmacy|american health packaging|sportpharm|redpharm|avkare|avpak|mckesson/i;

const first = (v) => (Array.isArray(v) ? v[0] : v) ?? null;
const ymd = (s) => (s && /^\d{8}$/.test(s) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6)}` : s ?? null);

/**
 * FDA approvals (Drugs@FDA via openFDA) for a brand, or failing that an active ingredient: each
 * application with its original approval date, brands and marketing statuses. Null when none.
 */
export async function fdaApprovals(name) {
  return cached(`fdaap|${name.toLowerCase()}`, 12 * 3600_000, async () => {
    const quoted = encodeURIComponent(`"${name.toUpperCase()}"`);
    for (const [field, by] of [['products.brand_name', 'brand'], ['products.active_ingredients.name', 'ingredient']]) {
      const res = await getJson('openFDA', `https://api.fda.gov/drug/drugsfda.json?search=${field}:${quoted}&limit=100`, { allow404: true });
      const apps = (res?.results ?? []).map((r) => {
        const orig = (r.submissions ?? []).filter((s) => s.submission_type === 'ORIG' && s.submission_status === 'AP').map((s) => ymd(s.submission_status_date)).sort()[0] ?? null;
        const products = r.products ?? [];
        return {
          application: r.application_number,
          sponsor: r.sponsor_name,
          approved_on: orig,
          brands: [...new Set(products.map((p) => p.brand_name).filter(Boolean))],
          statuses: [...new Set(products.map((p) => p.marketing_status).filter(Boolean))],
        };
      });
      if (apps.length) {
        apps.sort((a, b) => String(a.approved_on ?? '9').localeCompare(String(b.approved_on ?? '9')));
        return { by, apps, url: `https://www.accessdata.fda.gov/scripts/cder/daf/index.cfm?event=BasicSearch.process&searchterm=${encodeURIComponent(name)}` };
      }
    }
    return null;
  });
}

/** The most recent FDA label for a brand (or, failing that, a generic name). */
export async function fdaLabel(name, wanted, { reference = false, prefer = [], route = null } = {}) {
  const by = route ? `+AND+openfda.route:${route}` : '';
  const raw = await cached(`fda|${reference ? `ref${reference}|${prefer.join('/').toLowerCase()}|` : ''}${by}${name.toLowerCase()}`, 12 * 3600_000, async () => {
    const quoted = encodeURIComponent(`"${name}"`);
    if (reference) {
      // the original application's own label (NDA, then BLA), by generic then brand name: Crestor
      // for "rosuvastatin", not whichever generic maker updated last
      // prescription labels first: store-brand OTC labels share the NDA and crowd out the Rx one
      const rx = encodeURIComponent('"HUMAN PRESCRIPTION DRUG"');
      const tries = [];
      for (const type of reference === 'otc' ? [''] : [`+AND+openfda.product_type:${rx}`, '']) {
        for (const app of ['NDA*', 'BLA*']) for (const field of ['openfda.generic_name', 'openfda.brand_name']) tries.push({ type, app, field });
      }
      for (const { type, app, field } of tries) {
        {
          const res = await getJson('openFDA', `https://api.fda.gov/drug/label.json?search=${field}:${quoted}+AND+openfda.application_number:${app}${type}${by}&sort=effective_time:desc&limit=25`, { allow404: true });
          const own = (res?.results ?? []).filter((l) => !REPACKAGER.test(first(l.openfda?.manufacturer_name) ?? ''));
          if (!own.length) continue;
          const gen = (l) => String(first(l.openfda?.generic_name) ?? '').toLowerCase();
          // single-ingredient products before combinations (Prilosec before Talicia for omeprazole)
          const score = (l) => (/PRESCRIPTION/i.test(first(l.openfda?.product_type) ?? '') ? 4 : 0) + (/,| and /.test(gen(l)) ? 0 : 2) + (gen(l).startsWith(name.toLowerCase()) ? 1 : 0)
            // the substance itself before a salt with uses of its own (ibuprofen before ibuprofen lysine)
            + (gen(l) === name.toLowerCase() ? 0.5 : 0);
          return { ...[...own].sort((a, b) => score(b) - score(a))[0], _matched_on: `${field} (${app.slice(0, 3)})` };
        }
      }
      // the maker's own label may not be indexed yet (no openfda fields, as with Novo Nordisk's Ozempic
      // label in 2026) while repackagers' copies are: find it by its product listing and read brand,
      // labeler and route from its text
      const spl = await getJson('openFDA', `https://api.fda.gov/drug/label.json?search=spl_product_data_elements:${quoted}&sort=effective_time:desc&limit=25`, { allow404: true }).catch(() => null);
      const lower = name.toLowerCase();
      const wantBrands = [name, ...prefer].map((x) => String(x).toLowerCase());
      const words = (l) => String(first(l.spl_product_data_elements) ?? '').split(/\s+/);
      const unindexed = (spl?.results ?? []).filter((l) => !first(l.openfda?.manufacturer_name) && words(l).some((w) => w.toLowerCase() === lower));
      if (unindexed.length) {
        // the brand asked for ("semaglutide (Ozempic)") before another brand of the same substance,
        // the injection before an oral form named the same, then the newest
        const score = (l) => (wantBrands.includes(words(l)[0].toLowerCase()) ? 2 : 0) + (/\boral\b/i.test(words(l).slice(0, 3).join(' ')) ? 0 : 1);
        const best = [...unindexed].sort((a, b) => score(b) - score(a) || String(b.effective_time).localeCompare(String(a.effective_time)))[0];
        const text = JSON.stringify(best);
        let [brand, generic] = words(best);
        // "Warfarin Sodium": a salt is part of the generic name, not a second name
        if (generic && /^(?:sodium|potassium|calcium|magnesium|hydrochloride|hcl|hydrobromide|sulfate|sulphate|phosphate|acetate|citrate|maleate|mesylate|besylate|tartrate|succinate|fumarate|bromide|chloride)$/i.test(generic)) generic = `${brand} ${generic}`;
        const maker = text.match(/(?:Marketed|Distributed|Manufactured)\s+(?:by|for):?\s*([A-Z][\w.&/' -]{2,60}?)(?:,|\s+\d|<)/)?.[1]?.trim();
        const route = text.match(/\bfor (oral|intravenous|intramuscular|subcutaneous|topical|ophthalmic|nasal|inhalation|transdermal|rectal|vaginal|sublingual) use\b/i)?.[1]?.toUpperCase();
        if (maker && !REPACKAGER.test(maker)) {
          return { ...best, openfda: { brand_name: [brand], generic_name: generic ? [generic.toUpperCase()] : [], manufacturer_name: [maker], route: route ? [route] : [] }, _matched_on: 'spl_product_data_elements (label not yet indexed)' };
        }
      }
    }
    for (const field of ['openfda.brand_name', 'openfda.generic_name']) {
      const res = await getJson('openFDA', `https://api.fda.gov/drug/label.json?search=${field}:${quoted}${by}&sort=effective_time:desc&limit=25`, { allow404: true });
      const labels = res?.results ?? [];
      if (!labels.length) continue;
      // Repackagers republish the maker's label under their own name, often later; prefer the maker's.
      const own = labels.filter((l) => !REPACKAGER.test(first(l.openfda?.manufacturer_name) ?? ''));
      if (reference) {
        // the reference label: prescription before OTC, the original application (NDA/BLA) before
        // generics (ANDA), and the name asked for as the brand before a mere generic-name match
        const score = (l) => (/PRESCRIPTION/i.test(first(l.openfda?.product_type) ?? '') ? 4 : 0)
          + (/^(NDA|BLA)/.test(first(l.openfda?.application_number) ?? '') ? 2 : 0)
          + ((l.openfda?.brand_name ?? []).some((b) => b.toLowerCase() === name.toLowerCase()) ? 1 : 0);
        const best = [...(own.length ? own : labels)].sort((a, b) => score(b) - score(a))[0];
        return { ...best, _matched_on: field };
      }
      return { ...(own[0] ?? labels[0]), _matched_on: field };
    }
    return null;
  });
  if (!raw) return null;
  const out = shape(raw, wanted);
  // one label can carry several product names (Lantus, Lantus SoloStar): the one asked for is the one to say
  const own = [name, ...prefer].map((n) => (raw.openfda?.brand_name ?? []).find((b) => b.toLowerCase() === String(n).toLowerCase()) ?? null).find(Boolean)
    ?? prefer.map((n) => String(n)).find((n) => n && String(out.brand ?? '').toLowerCase().startsWith(`${n.toLowerCase()} `));
  return own ? { ...out, brand: own } : out;
}

/** Of labels sold under one name, the maker's own before a repackager's, then the newest; and how many there are. */
export function namedLabel(labels, name) {
  const plain = (x) => String(x ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
  const same = labels.filter((l) => (l.openfda?.brand_name ?? []).some((b) => plain(b) === plain(name)) && !/,| and /i.test(first(l.openfda?.generic_name) ?? ''))
    // the one that states the whole generic name ("LOSARTAN POTASSIUM", not "LOSARTAN") first, then the newest
    .sort((a, b) => (plain(first(b.openfda?.generic_name)) === plain(name)) - (plain(first(a.openfda?.generic_name)) === plain(name)) || String(b.effective_time).localeCompare(String(a.effective_time)));
  const own = same.filter((l) => !REPACKAGER.test(first(l.openfda?.manufacturer_name) ?? ''));
  const list = own.length ? own : same;
  const others = list.slice(1).map((l) => ({ maker: first(l.openfda?.manufacturer_name), date: ymd(l.effective_time) }))
    .filter((x, i, all) => x.maker !== first(list[0].openfda?.manufacturer_name) && all.findIndex((y) => y.maker === x.maker) === i);
  return list.length ? { best: list[0], others, dates: same.map((l) => ymd(l.effective_time)) } : null;
}

/** The label sold under exactly this product name ("Losartan Potassium"), with the other makers' dates; null when none is. */
export async function fdaLabelNamed(name, wanted) {
  const got = await cached(`fdanamed|${name.toLowerCase()}`, 12 * 3600_000, async () => {
    const res = await getJson('openFDA', `https://api.fda.gov/drug/label.json?search=openfda.brand_name:${encodeURIComponent(`"${name}"`)}&sort=effective_time:desc&limit=100`, { allow404: true });
    return namedLabel(res?.results ?? [], name);
  });
  return got ? { ...shape({ ...got.best, _matched_on: 'openfda.brand_name (exact)' }, wanted), others: got.others, dates: got.dates } : null;
}

/** One label by its DailyMed set id, or null. */
export async function fdaLabelById(setId, wanted) {
  const raw = await cached(`fdaid|${setId.toLowerCase()}`, 12 * 3600_000, async () => {
    const res = await getJson('openFDA', `https://api.fda.gov/drug/label.json?search=set_id:%22${encodeURIComponent(setId.toLowerCase())}%22&limit=1`, { allow404: true });
    return res?.results?.[0] ?? null;
  });
  return raw ? shape({ ...raw, _matched_on: 'set_id' }, wanted) : null;
}

/** The label of a medicine that took effect on one day (YYYYMMDD), the maker's own before a repackager's, or null. */
export async function fdaLabelDated(name, date, wanted) {
  const raw = await cached(`fdadate|${name.toLowerCase()}|${date}`, 12 * 3600_000, async () => {
    for (const field of ['openfda.generic_name', 'openfda.brand_name']) {
      const res = await getJson('openFDA', `https://api.fda.gov/drug/label.json?search=${field}:${encodeURIComponent(`"${name}"`)}+AND+effective_time:${date}&limit=25`, { allow404: true });
      const all = res?.results ?? [];
      if (all.length) return all.find((l) => !REPACKAGER.test(first(l.openfda?.manufacturer_name) ?? '')) ?? all[0];
    }
    return null;
  });
  return raw ? shape({ ...raw, _matched_on: 'name and effective date' }, wanted) : null;
}

function shape(raw, wanted) {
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
