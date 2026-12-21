// FDA recall (enforcement report) records from openFDA, by recall number. The number's letter says
// which product area holds it: D drugs, F food, Z devices.
import { cached, getJson } from '../http.js';

const AREAS = { D: 'drug', F: 'food', Z: 'device' };

/** Recall numbers in a text, upper-cased: "D-0196-2027". */
export const recallNumbers = (text) => [...new Set((String(text).match(/\b[DFZ]-\d{3,5}-\d{4}\b/gi) ?? []).map((s) => s.toUpperCase()))];

const isoDate = (d) => (/^\d{8}$/.test(d ?? '') ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}` : d ?? null);

/** The enforcement record for a recall number, or null when openFDA has none. */
export async function fdaRecall(number) {
  const n = number.toUpperCase();
  const first = AREAS[n[0]];
  const areas = [first, ...Object.values(AREAS).filter((a) => a !== first)];
  return cached(`recall|${n}`, 6 * 3600_000, async () => {
    for (const area of areas) {
      const res = await getJson('openFDA', `https://api.fda.gov/${area}/enforcement.json?search=recall_number:"${n}"&limit=1`, { allow404: true });
      const r = res?.results?.[0];
      if (!r) continue;
      return {
        number: r.recall_number,
        area,
        firm: r.recalling_firm ?? null,
        classification: r.classification ?? null,
        status: r.status ?? null,
        report_date: isoDate(r.report_date),
        initiation_date: isoDate(r.recall_initiation_date),
        classification_date: isoDate(r.center_classification_date),
        termination_date: isoDate(r.termination_date),
        reason: r.reason_for_recall ?? null,
        product: r.product_description ?? null,
        quantity: r.product_quantity ?? null,
        distribution: r.distribution_pattern ?? null,
        voluntary: r.voluntary_mandated ?? null,
        location: [r.city, r.state, r.country].filter(Boolean).join(', ') || null,
        event_id: r.event_id ?? null,
        url: `https://api.fda.gov/${area}/enforcement.json?search=recall_number:%22${encodeURIComponent(n)}%22`,
      };
    }
    return null;
  });
}
