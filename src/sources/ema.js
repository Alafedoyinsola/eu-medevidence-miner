// European Medicines Agency: the centrally authorised medicines table (refreshed daily by EMA)
// and the EPAR product information PDF (SmPC), from which SmPC sections 4.1-4.4 are read.
import { extractText, getDocumentProxy } from 'unpdf';
import { cached, getBytes, getJson, getText, UpstreamError } from '../http.js';

const SOURCE = 'EMA';
const TABLE = 'https://www.ema.europa.eu/en/documents/report/medicines-output-medicines_json-report_en.json';

const date = (s) => {
  const m = String(s ?? '').match(/(\d{2})\/(\d{2})\/(\d{4})/);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
};
const yes = (v) => String(v).toLowerCase() === 'yes';
export const norm = (s) => String(s ?? '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

export async function emaTable() {
  return cached('ema-table', 6 * 3600_000, async () => {
    const json = await getJson(SOURCE, TABLE, { timeoutMs: 60000 });
    const rows = (json.data ?? []).filter((r) => r.category === 'Human');
    return { rows, timestamp: json.meta?.timestamp ?? null };
  });
}

function shape(r) {
  return {
    name: r.name_of_medicine,
    product_number: r.ema_product_number,
    status: r.medicine_status,
    inn: r.international_non_proprietary_name_common_name || null,
    active_substance: r.active_substance || null,
    atc: r.atc_code_human || null,
    therapeutic_area: r.therapeutic_area_mesh || null,
    indication_summary: r.therapeutic_indication || null,
    holder: r.marketing_authorisation_developer_applicant_holder || null,
    authorised_on: date(r.marketing_authorisation_date),
    latest_ec_decision: date(r.european_commission_decision_date),
    withdrawn_or_lapsed_on: date(r.withdrawal_expiry_revocation_lapse_of_marketing_authorisation_date),
    suspended_on: date(r.suspension_of_marketing_authorisation_date),
    refused_on: date(r.refusal_of_marketing_authorisation_date),
    application_withdrawn_on: date(r.withdrawal_of_application_date),
    flags: {
      orphan: yes(r.orphan_medicine),
      conditional: yes(r.conditional_approval),
      exceptional_circumstances: yes(r.exceptional_circumstances),
      additional_monitoring: yes(r.additional_monitoring),
      biosimilar: yes(r.biosimilar),
      generic: yes(r.generic),
      advanced_therapy: yes(r.advanced_therapy),
      prime: yes(r.prime_priority_medicine),
    },
    product_information_revision: r.revision_number || null,
    last_updated: date(r.last_updated_date),
    url: r.medicine_url,
  };
}

/**
 * Medicines whose brand name or active substance is `name`. A brand match wins; a substance
 * match returns every EU brand of that substance, authorised ones first.
 */
export async function findMedicines(name) {
  const { rows, timestamp } = await emaTable();
  const n = norm(name);
  if (!n) return { matches: [], timestamp };
  const brand = rows.filter((r) => norm(r.name_of_medicine) === n);
  if (brand.length) return { matches: brand.map(shape), by: 'brand', timestamp };
  const subst = rows.filter((r) => norm(r.active_substance).split(/ /).join(' ') === n || norm(r.international_non_proprietary_name_common_name) === n);
  const rank = (m) => (m.status === 'Authorised' ? 0 : 1);
  return { matches: subst.map(shape).sort((a, b) => rank(a) - rank(b)), by: 'substance', timestamp };
}

/** Every EU brand and substance name, for spotting a medicine inside free text. */
export async function medicineVocabulary() {
  const { rows } = await emaTable();
  return cached('ema-vocab', 6 * 3600_000, () => {
    const out = new Map();
    for (const r of rows) {
      for (const v of [r.name_of_medicine, r.active_substance, r.international_non_proprietary_name_common_name]) {
        const k = norm(v);
        if (k.length >= 4 && !out.has(k)) out.set(k, v);
      }
    }
    return out;
  });
}

async function productInfoUrl(med) {
  const slug = norm(med.name).replace(/ /g, '-');
  const guess = `https://www.ema.europa.eu/en/documents/product-information/${slug}-epar-product-information_en.pdf`;
  try {
    const html = await getText(SOURCE, med.url, { timeoutMs: 20000 });
    const m = html.match(/href="([^"]*epar-product-information_en\.pdf)"/i);
    if (m) return new URL(m[1], 'https://www.ema.europa.eu').href;
  } catch { /* fall back to the usual EMA document path */ }
  return guess;
}

const SECTION = {
  indications: ['4.1', 'Therapeutic indications'],
  posology: ['4.2', 'Posology and method of administration'],
  contraindications: ['4.3', 'Contraindications'],
  warnings: ['4.4', 'Special warnings and precautions for use'],
  interactions: ['4.5', 'Interaction with other medicinal products'],
  pregnancy: ['4.6', 'Fertility, pregnancy and lactation'],
  adverse_reactions: ['4.8', 'Undesirable effects'],
};
const ORDER = ['4.1', '4.2', '4.3', '4.4', '4.5', '4.6', '4.7', '4.8', '4.9', '5.1'];

/**
 * SmPC sections from the EPAR product information PDF. The PDF holds the SmPC first (then the
 * labelling and package leaflet); where it bundles several strengths, the first SmPC is read.
 */
export async function smpcSections(med, wanted) {
  const url = await productInfoUrl(med);
  const text = await cached(`smpc|${url}`, 24 * 3600_000, async () => {
    const bytes = await getBytes(SOURCE, url, { timeoutMs: 45000 });
    const pdf = await getDocumentProxy(bytes);
    const pages = Math.min(pdf.numPages, 25);
    const out = [];
    for (let i = 1; i <= pages; i++) {
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      out.push(content.items.map((it) => it.str + (it.hasEOL ? '\n' : '')).join(''));
    }
    return out.join('\n');
  });
  const sections = {};
  for (const key of wanted) {
    const spec = SECTION[key];
    if (!spec) continue;
    const [num, title] = spec;
    const start = text.search(new RegExp(`(^|\\n)\\s*${num.replace('.', '\\.')}\\s+${title.split(' ')[0]}`, 'i'));
    if (start < 0) { sections[key] = null; continue; }
    const next = ORDER[ORDER.indexOf(num) + 1];
    const rest = text.slice(start);
    const endRel = next ? rest.slice(4).search(new RegExp(`\\n\\s*${next.replace('.', '\\.')}\\s+[A-Z]`)) : -1;
    const body = (endRel > 0 ? rest.slice(0, endRel + 4) : rest.slice(0, 4000))
      .replace(new RegExp(`^\\s*${num.replace('.', '\\.')}\\s+[^\\n]*\\n`), '')
      .replace(/\n\d{1,3}\n/g, '\n')
      .replace(/[ \t]+/g, ' ')
      // the PDF wraps lines mid-sentence; keep a break only after . : ; or before a bullet
      .replace(/([^.:;\n])\n(?!\s*[•\-–]\s)/g, '$1 ')
      .trim();
    sections[key] = body.slice(0, 3000);
  }
  if (!Object.values(sections).some(Boolean)) throw new UpstreamError(SOURCE, 'the product information PDF had no readable SmPC sections');
  return { url, sections };
}

export const SMPC_KEYS = Object.keys(SECTION);
