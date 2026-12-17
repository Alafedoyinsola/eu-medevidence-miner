// CONTENT_EXTRACTION_GENERAL: the official EU (EMA EPAR / SmPC) and US (FDA label) product
// information for one medicine, the sections asked for, and where they differ.
import { clip, getJson, InputError } from '../http.js';
import { findMedicines, smpcSections } from '../sources/ema.js';
import { fdaLabel, rxnorm } from '../sources/us.js';

class NotFound extends Error {}
export { NotFound };

const FIELD_WORDS = [
  ['indications', /indicat|use[sd]? for|therapeutic/i],
  ['contraindications', /contra/i],
  ['warnings', /warning|precaution|boxed|black box/i],
  ['posology', /dos(e|age|ing)|posology|administration/i],
  ['interactions', /interact/i],
  ['pregnancy', /pregnan|lactation|breast/i],
  ['adverse_reactions', /adverse|side effect|undesirable/i],
  ['status', /status|authori[sz]|approv|holder|date|revision|orphan|conditional|monitoring/i],
];

export function readFields(fields) {
  const f = String(fields ?? '');
  const out = FIELD_WORDS.filter(([, re]) => re.test(f)).map(([k]) => k);
  return out.length ? out : ['indications', 'contraindications', 'warnings', 'status'];
}

async function nameFromContent(content) {
  const c = content.trim();
  let m = c.match(/ema\.europa\.eu\/en\/(?:medicines\/human\/EPAR|documents\/product-information)\/([a-z0-9-]+?)(?:-epar-product-information_en\.pdf)?(?:[/?#]|$)/i);
  if (m) return m[1].replace(/-/g, ' ');
  m = c.match(/setid=([0-9a-f-]{36})/i);
  if (m) {
    const res = await getJson('openFDA', `https://api.fda.gov/drug/label.json?search=set_id:"${m[1]}"&limit=1`, { allow404: true });
    const r = res?.results?.[0];
    if (r) return r.openfda?.brand_name?.[0] ?? r.openfda?.generic_name?.[0];
    throw new NotFound(`no FDA label has set id ${m[1]}`);
  }
  if (/^https?:\/\//i.test(c)) throw new InputError('give a medicine name, an EMA EPAR page or PDF, or a DailyMed set id link');
  // "Ozempic 1 mg solution for injection in pre-filled pen" -> "Ozempic"
  return c.replace(/\b\d[\d.,]*\s*(mg|mcg|µg|g|ml|iu|units?|%)\b.*$/i, '').replace(/\b(tablets?|capsules?|injection|solution|suspension|film-coated|pre-filled|pen|oral|cream|ointment|powder)\b.*$/i, '').trim() || c;
}

const STOP = new Set(('with patients patient known including other these those their which should used when been have from into than that this '
  + 'active substance listed section any the and for are not who also reported indicated indications usage use adjunct treatment '
  + 'contraindicated medicinal products product adults following there where while see warnings precautions').split(' '));

/** Words that carry the clinical meaning, plus acronyms (MTC, MEN 2), minus the medicine's own names. */
function keyTerms(s, names = []) {
  const skip = new Set(names.flatMap((n) => String(n ?? '').toLowerCase().split(/\W+/)));
  const words = String(s).toLowerCase().match(/[a-z][a-z-]{5,}/g) ?? [];
  const acronyms = String(s).match(/\b[A-Z]{2,5}\b(?:\s?\d)?/g)?.map((a) => a.toLowerCase()) ?? [];
  return new Set([...words, ...acronyms].filter((w) => !STOP.has(w) && !skip.has(w)));
}

/** Contraindication items one side lists whose clinical terms the other side's section never mentions. */
function onlyIn(a, b, names) {
  const other = String(b ?? '').toLowerCase();
  const seen = new Set();
  return String(a ?? '')
    .split(/\n|•|(?<=\.)\s+(?=[A-Z])/)
    .map((x) => x.replace(/^\s*\d+\s+CONTRAINDICATIONS\s*/i, '').trim())
    .filter((x) => x.length > 12 && !/:\s*$/.test(x) && !/\(\s*\d+(\.\d+)?\s*\)\s*\.?$/.test(x)) // headers; US "Highlights" repeats
    .filter((it) => {
      const terms = [...keyTerms(it, names)];
      if (!terms.length) return false;
      // both sides list hypersensitivity: the same contraindication worded differently
      if (/hypersensitiv/i.test(it) && other.includes('hypersensitiv')) return false;
      const key = terms.sort().join(' ');
      if (seen.has(key)) return false;
      seen.add(key);
      return terms.filter((t) => other.includes(t)).length / terms.length < 0.3;
    })
    .map((x) => clip(x, 240));
}

export async function extractLabel(input) {
  const content = String(input.content ?? input.medicine ?? input.url ?? '').trim();
  if (!content) throw new InputError('content is required: a medicine name, or an EMA EPAR or DailyMed link');
  if (content.length > 500) throw new InputError('content is longer than 500 characters');
  const wanted = readFields(input.fields);
  const sectionKeys = wanted.filter((k) => k !== 'status');
  const name = await nameFromContent(content);

  // EU: brand first; else the RxNorm ingredient, which lists every EU brand of the substance
  let eu = await findMedicines(name);
  const rx = await rxnorm(name).catch(() => null);
  if (!eu.matches.length && rx?.ingredients?.length) eu = await findMedicines(rx.ingredients[0]);
  const euMed = eu.matches[0] ?? null;

  // US: the same brand, else a US brand or the ingredient RxNorm gives
  const usNames = [name, ...(rx?.brands ?? []), ...(rx?.ingredients ?? []), euMed?.inn].filter(Boolean);
  let us = null;
  for (const n of [...new Set(usNames)].slice(0, 4)) {
    us = await fdaLabel(n, [...sectionKeys, 'boxed_warning']).catch(() => null);
    if (us) break;
  }
  if (!euMed && !us) throw new NotFound(`"${name}" is neither a centrally authorised EU medicine in EMA's register nor on an FDA label`);

  let smpc = null;
  let smpcError = null;
  if (euMed && sectionKeys.length && euMed.status === 'Authorised') {
    try { smpc = await smpcSections(euMed, sectionKeys); } catch (err) { smpcError = err.message; }
  }

  const differences = [];
  if (us?.sections?.boxed_warning) differences.push(`US label carries a boxed warning: "${clip(us.sections.boxed_warning, 200)}". The EU SmPC has no boxed-warning format${euMed?.flags.additional_monitoring ? '; the EU product is under additional monitoring (black triangle)' : ''}.`);
  const names = [name, euMed?.name, euMed?.inn, us?.brand, us?.generic];
  if (smpc?.sections.contraindications && us?.sections?.contraindications) {
    for (const x of onlyIn(us.sections.contraindications, smpc.sections.contraindications, names)) differences.push(`US-only contraindication: ${x}`);
    for (const x of onlyIn(smpc.sections.contraindications, us.sections.contraindications, names)) differences.push(`EU-only contraindication: ${x}`);
  }
  if (smpc?.sections.indications && us?.sections?.indications) {
    const euT = keyTerms(smpc.sections.indications, names);
    const usT = keyTerms(us.sections.indications, names);
    const usOnly = [...usT].filter((t) => !euT.has(t)).slice(0, 12);
    const euOnly = [...euT].filter((t) => !usT.has(t)).slice(0, 12);
    if (usOnly.length || euOnly.length) differences.push(`Indication wording differs. Terms only in the US text: ${usOnly.join(', ') || 'none'}. Terms only in the EU text: ${euOnly.join(', ') || 'none'}.`);
  }

  const eus = euMed ? `EU (EMA ${euMed.product_number}): ${euMed.name}, ${euMed.status}${euMed.authorised_on ? ` since ${euMed.authorised_on}` : ''}, holder ${euMed.holder}, INN ${euMed.inn}, product information revision ${euMed.product_information_revision} (EMA updated ${euMed.last_updated}).` : `EU: "${name}" is not a centrally authorised medicine in EMA's register (it may be authorised nationally, which this source does not cover).`;
  const uss = us ? `US (FDA label, set id ${us.set_id}): ${us.brand ?? us.generic}, ${us.manufacturer}, ${us.application_number ?? ''}, label effective ${us.label_effective}.` : `US: no FDA structured product label found for "${name}".`;
  const sectionText = sectionKeys.map((k) => [
    smpc?.sections[k] ? `EU SmPC ${k}: ${clip(smpc.sections[k], 900)}` : null,
    us?.sections?.[k] ? `US label ${k}: ${clip(us.sections[k], 900)}` : null,
  ].filter(Boolean).join('\n')).filter(Boolean).join('\n\n');

  const entities = [
    euMed && `EU status: ${euMed.status}`,
    euMed?.authorised_on && `EU authorised: ${euMed.authorised_on}`,
    euMed?.inn && `INN: ${euMed.inn}`,
    euMed?.atc && `ATC: ${euMed.atc}`,
    euMed?.holder && `EU holder: ${euMed.holder}`,
    ...Object.entries(euMed?.flags ?? {}).filter(([, v]) => v).map(([k]) => `EU flag: ${k.replace(/_/g, ' ')}`),
    rx?.rxcui && `RxNorm: ${rx.rxcui}`,
    us?.application_number && `US application: ${us.application_number}`,
    us?.label_effective && `US label effective: ${us.label_effective}`,
    us && `US boxed warning: ${us.sections?.boxed_warning ? 'yes' : 'no'}`,
  ].filter(Boolean);

  const briefParts = [
    euMed ? `EU: ${euMed.status}${euMed.authorised_on ? ` ${euMed.authorised_on}` : ''}` : 'EU: not central',
    us ? `US label: ${us.label_effective}` : 'US: no label',
    us ? `boxed: ${us.sections?.boxed_warning ? 'yes' : 'no'}` : null,
  ].filter(Boolean);

  return {
    answer: [eus, uss, differences.length ? `${differences.length} documented difference${differences.length === 1 ? '' : 's'}: ${clip(differences.join(' '), 600)}` : 'No difference found automatically in the sections compared.'].join(' '),
    title: `${euMed?.name ?? us?.brand ?? name}: EU and US product information`,
    content: [eus, uss, sectionText, differences.length ? `Differences found automatically (check against the cited passages): ${differences.join(' ')}` : null, smpcError ? `EU SmPC text could not be read: ${smpcError}.` : null].filter(Boolean).join('\n\n'),
    url: smpc?.url ?? euMed?.url ?? us?.url,
    entities,
    brief: clip(briefParts.join('; '), 80),
    eu: euMed ? { ...euMed, other_eu_products_same_substance: eu.by === 'substance' ? eu.matches.slice(1).map((m) => `${m.name} (${m.status})`) : [], smpc: smpc ? { url: smpc.url, sections: smpc.sections } : null } : null,
    us,
    rxnorm: rx,
    differences,
    sources: [euMed?.url, smpc?.url, us?.url, rx && `https://mor.nlm.nih.gov/RxNav/search?searchBy=RXCUI&searchTerm=${rx.rxcui}`].filter(Boolean),
    note: 'Public regulatory product information for research and comparison. Not prescribing or dosing advice.',
  };
}
