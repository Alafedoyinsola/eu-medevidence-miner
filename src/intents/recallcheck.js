// Requests to verify an FDA recall ("Pharmacovigilance recall verification for US FDA enforcement
// record D-0196-2027: verify the recalling firm, recall classification, report date, status, and
// stated reason for recall"), answered from the enforcement record itself (openFDA). A class,
// status or report date the request states is checked against the record.
import { clip } from '../http.js';
import { fdaRecall, recallNumbers } from '../sources/fdarecall.js';

export const RECALL_REQUEST = /\b[DFZ]-\d{3,5}-\d{4}\b/i;

const ROMAN = { 1: 'I', 2: 'II', 3: 'III' };
const MONTHS = 'january february march april may june july august september october november december'.split(' ');

/** What the request itself states: a class ("Class II"), a status, dates (ISO or "December 9, 2026"). */
export function statedRecall(text) {
  const cls = text.match(/\bclass\s+(III|II|I|[123])\b/i)?.[1];
  const status = text.match(/\b(ongoing|completed|terminated|pending)\b/i)?.[1];
  const dates = [
    ...[...text.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)].map((m) => `${m[1]}-${m[2]}-${m[3]}`),
    ...[...text.matchAll(/\b([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})\b/g)]
      .filter((m) => MONTHS.includes(m[1].toLowerCase()))
      .map((m) => `${m[3]}-${String(MONTHS.indexOf(m[1].toLowerCase()) + 1).padStart(2, '0')}-${m[2].padStart(2, '0')}`),
  ];
  return {
    classification: cls ? `Class ${ROMAN[cls] ?? cls.toUpperCase()}` : null,
    status: status ? status[0].toUpperCase() + status.slice(1).toLowerCase() : null,
    dates,
  };
}

/** The answer to a recall request, or null when no number in it is in openFDA (the caller goes on). */
export async function recallCheck(claim) {
  let rec = null;
  let unread = false;
  const numbers = recallNumbers(claim);
  for (const n of numbers) {
    rec = await fdaRecall(n).catch(() => { unread = true; return null; });
    if (rec) break;
  }
  if (!rec) {
    // openFDA could not be read: the caller goes on; read and empty: say so
    if (unread || !numbers.length) return null;
    const reasoning = `openFDA's drug, food and device enforcement reports have no recall numbered ${numbers.join(' or ')}, so the request cannot be confirmed. A recall usually appears there within days of FDA classifying it; check the number.`;
    return { claim, verdict: 'Unverified', brief: clip(`Unverified: no FDA recall ${numbers[0]}`, 80), answer: `Unverified. ${reasoning}`, reasoning, sources: [`https://api.fda.gov/drug/enforcement.json?search=recall_number:%22${numbers[0]}%22`, 'https://www.accessdata.fda.gov/scripts/ires/index.cfm'], noRewrite: true };
  }

  const said = statedRecall(claim);
  const wrong = [];
  if (said.classification && rec.classification && said.classification !== rec.classification) wrong.push(`the classification is ${rec.classification}, not ${said.classification}`);
  if (said.status && rec.status && said.status.toLowerCase() !== rec.status.toLowerCase()) wrong.push(`the status is ${rec.status}, not ${said.status}`);
  const recDates = [rec.report_date, rec.initiation_date, rec.classification_date, rec.termination_date].filter(Boolean);
  const badDates = said.dates.filter((d) => !recDates.includes(d));
  if (said.dates.length && badDates.length === said.dates.length) wrong.push(`the report date is ${rec.report_date} (recall initiated ${rec.initiation_date ?? 'date not stated'}), not ${badDates.join(' or ')}`);

  const facts = [
    `recalling firm ${rec.firm ?? 'not stated'}${rec.location ? ` (${rec.location})` : ''}`,
    `classification ${rec.classification ?? 'not stated'}`,
    `report date ${rec.report_date ?? 'not stated'}`,
    `status ${rec.status ?? 'not stated'}`,
    rec.initiation_date ? `recall initiated ${rec.initiation_date}` : null,
    rec.termination_date ? `terminated ${rec.termination_date}` : null,
    rec.voluntary ? clip(rec.voluntary, 60) : null,
  ].filter(Boolean).join('; ');
  const body = `FDA enforcement record ${rec.number} (${rec.area}): ${facts}. Stated reason for recall: "${clip(rec.reason ?? 'not stated', 260)}" Product: "${clip(rec.product ?? 'not stated', 200)}"${rec.distribution ? ` Distribution: ${clip(rec.distribution, 120)}.` : ''} Source: openFDA ${rec.area} enforcement reports.`;

  const verdict = wrong.length ? 'False' : 'True';
  const lead = wrong.length
    ? `The request is wrong on the record: ${wrong.join('; ')}.`
    : `FDA enforcement record ${rec.number} exists: ${rec.firm ?? 'the firm'} recall, ${rec.classification ?? 'class not stated'}, reported ${rec.report_date ?? 'date not stated'}, status ${rec.status ?? 'not stated'}.`;
  const reasoning = `${lead} ${body}`;
  return { claim, verdict, brief: clip(`${verdict}: FDA recall ${rec.number}, ${rec.classification ?? ''}, ${rec.status ?? ''}`, 80), answer: `${verdict}. ${reasoning}`, reasoning, sources: [rec.url, 'https://www.accessdata.fda.gov/scripts/ires/index.cfm'], noRewrite: true };
}
