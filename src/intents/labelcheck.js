// Requests to verify what a medicine's US FDA label says ("The official US FDA product label for
// omeprazole: verify its generic name, route of administration, label effective date, key labelled
// indications and major warnings"), answered from the current label itself (openFDA drug/label, the
// SPL documents DailyMed publishes). A route the request states is checked against the label.
import { clip } from '../http.js';
import { fdaLabel } from '../sources/us.js';

export const LABEL_REQUEST = /\b(?:fda|u\.?s\.?)\b[^.]{0,40}\blabel(?:l?ed|ing)?\b|\blabel(?:l?ed|ing)?\b[^.]{0,60}\b(?:generic name|route of administration|labeler|effective date|indications?|warnings?)\b/i;

const ROUTES = ['oral', 'intravenous', 'intramuscular', 'subcutaneous', 'topical', 'inhalation', 'respiratory', 'ophthalmic', 'nasal', 'transdermal', 'rectal', 'vaginal', 'sublingual', 'buccal', 'otic', 'intrathecal'];
const SAME_ROUTE = { inhalation: 'respiratory (inhalation)', respiratory: 'respiratory (inhalation)' };

/** Drug names the request names, most likely first: "label for X (Y)", then a trailing "for X". */
export function labelSubjects(text) {
  const out = [];
  const add = (s) => {
    const n = String(s ?? '').replace(/^(?:the|a|an)\s+/i, '').replace(/[\s,;:.]+$/, '').trim();
    if (n && n.length <= 60 && !out.some((x) => x.toLowerCase() === n.toLowerCase())) out.push(n);
  };
  const m = text.match(/\blabel(?:l?ed)?\b[^.:]{0,40}?\bfor\s+([A-Za-z0-9][\w\s/+-]*?)\s*(?:\(([^)]+)\))?\s*(?:[:.,;—–]|\s-\s|$|\s+(?:verify|confirm|and|including|that|with)\b)/i)
    ?? text.match(/\bfor\s+([A-Za-z0-9][\w\s/+-]*?)\s*(?:\(([^)]+)\))?\s*[.:]?\s*$/i);
  if (m) {
    // the more specific name first: 'albuterol (Albuterol Sulfate HFA)' asks about the HFA inhaler
    const [a, b] = [m[1], m[2]].map((x) => x?.trim());
    if (b && b.toLowerCase() !== a?.toLowerCase() && b.toLowerCase().includes(String(a).toLowerCase())) { add(b); add(a); } else { add(a); add(b); }
    // "Albuterol Sulfate HFA" -> also "Albuterol"
    add(m[1]?.split(/\s+/)[0]);
  }
  return out;
}

const HINT_KEYS = /^(?:drug|drug_?name|medicine|medication|product|product_?name|brand|brand_?name|generic|generic_?name|name|subject|entity|topic|query|question|context|text|content)$/i;

/** Drug names sent beside the claim ({ drug: 'ibuprofen' }), for a request whose text names none. */
export function hintedSubjects(extra = {}) {
  const out = [];
  for (const [k, v] of Object.entries(extra)) {
    if (!HINT_KEYS.test(k)) continue;
    const t = String(v).trim();
    const found = labelSubjects(t);
    if (found.length) out.push(...found);
    else if (t.length <= 60 && t.split(/\s+/).length <= 4) out.push(t);
  }
  return [...new Set(out)];
}

/** The answer to a label request, or null when no label could be found (the caller goes on). */
export async function labelCheck(claim, extra = {}) {
  const own = labelSubjects(claim);
  const names = own.length ? own : hintedSubjects(extra);
  let label = null;
  let asked = null;
  for (const n of names) {
    label = await fdaLabel(n, ['indications', 'boxed_warning', 'warnings', 'contraindications'], { reference: /\b(?:otc|over[- ]the[- ]counter)\b/i.test(claim) ? 'otc' : true, prefer: names }).catch(() => null);
    if (label) { asked = n; break; }
  }
  if (!label) return null;

  const s = label.sections;
  const route = label.route ? label.route.toLowerCase() : null;
  // a route the request itself states ("... is taken by inhalation")
  const claimedRoutes = ROUTES.filter((r) => new RegExp(`\\b${r}\\b`, 'i').test(claim));
  const norm = (r) => SAME_ROUTE[r] ?? r;
  const routeWrong = route && claimedRoutes.length && !claimedRoutes.some((r) => norm(r) === norm(route) || route.includes(r));

  const facts = [
    `generic name ${label.generic ?? 'not stated'}`,
    label.brand && label.brand.toLowerCase() !== String(label.generic).toLowerCase() ? `brand ${label.brand}` : null,
    `route ${route ?? 'not stated'}`,
    `labeler ${label.manufacturer ?? 'not stated'}`,
    `label effective ${label.label_effective ?? 'not stated'}`,
  ].filter(Boolean).join('; ');
  // a label section holds the full text, then its highlights again: keep the first, drop cross-references
  const section = (text, head, max) => {
    let t = String(text).replace(head, '').replace(/\[see [^\]]*\]\s*\.?/gi, '').replace(/\(\s*\d+(?:\.\d+)?\s*\)/g, '').replace(/\s+([.,;:])/g, '$1').replace(/\s+/g, ' ').trim();
    const names = [label.brand, label.generic].filter(Boolean).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    if (names.length) {
      const again = new RegExp(`\\b(?:${names.join('|')})\\b(?: \\([^)]*\\))? is (?:an? |indicated|contraindicated)`, 'gi');
      const at = [...t.matchAll(again)].map((m) => m.index);
      if (at.length > 1 && at[1] > 80) t = t.slice(0, at[1]).trim();
    }
    // numbered subsections ("1.1 Hypertension ...") restate what came before
    const full = t.search(/\s(?:WARNING:[^.]*?)?See full prescribing information/i);
    if (full > 80) t = t.slice(0, full).trim();
    const sub = t.search(/\s\d{1,2}\.\d\s+[A-Z]/);
    if (sub > 80) t = t.slice(0, sub).trim();
    return clip(t, max);
  };
  const warn = s.boxed_warning ? `Boxed warning: "${section(s.boxed_warning, /^boxed warning:?\s*/i, 300)}"` : s.warnings ? `Major warnings: "${section(s.warnings, /^\d*\.?\s*warnings and precautions:?\s*/i, 360)}"` : 'No warnings section was found.';
  const body = `The current FDA label for ${label.brand ?? asked} gives: ${facts}. Indications: "${s.indications ? section(s.indications, /^\d*\.?\s*indications (?:and|&) usage:?\s*/i, 700) : 'not stated'}" ${warn}${s.contraindications ? ` Contraindications: "${section(s.contraindications, /^\d*\.?\s*contraindications:?\s*/i, 360)}"` : ''} Source: the label on DailyMed (openFDA drug/label); not dosing advice.`;

  const verdict = routeWrong ? 'False' : 'True';
  const lead = routeWrong
    ? `The request's route is wrong: the label's route of administration is ${route}, not ${claimedRoutes.join(' or ')}.`
    : `The official FDA label for ${label.brand ?? asked} exists and states the following.`;
  const reasoning = `${lead} ${body}`;
  return { claim, verdict, brief: clip(`${verdict}: FDA label, ${label.brand ?? asked}`, 80), answer: `${verdict}. ${reasoning}`, reasoning, sources: [label.url], noRewrite: true };
}
