// Requests to verify what a medicine's US FDA label says ("The official US FDA product label for
// omeprazole: verify its generic name, route of administration, label effective date, key labelled
// indications and major warnings"), answered from the current label itself (openFDA drug/label, the
// SPL documents DailyMed publishes). A route the request states is checked against the label.
import { clip } from '../http.js';
import { coverage } from './coverage.js';
import { fdaLabel, fdaLabelById, fdaLabelDated, fdaLabelNamed } from '../sources/us.js';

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

/** "losartan (Losartan Potassium)": a label sold under the medicine's own generic name, not the brand's; that name, or null. */
export function genericProduct(text) {
  const m = String(text).match(/\bfor\s+([A-Za-z][\w-]*(?:\s[a-z][\w-]*)?)\s*\(([^)]{3,60})\)/);
  return m && m[2].toLowerCase().split(/[\s,]+/).includes(m[1].toLowerCase().split(' ')[0]) ? m[2].trim() : null;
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
  const wanted = ['indications', 'boxed_warning', 'cautions', 'warnings', 'contraindications'];
  const product = genericProduct(claim);
  // a brand's label is read beside it: its date is the other one that may be meant
  const [named, original] = product ? await Promise.all([fdaLabelNamed(product, wanted).catch(() => null), fdaLabel(names.at(-1), ['indications'], { reference: true, prefer: names }).catch(() => null)]) : [null, null];
  if (named) { label = named; asked = product; }
  for (const n of label ? [] : names) {
    label = await fdaLabel(n, wanted, { reference: /\b(?:otc|over[- ]the[- ]counter)\b/i.test(claim) ? 'otc' : true, prefer: names }).catch(() => null);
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
  if (s.warnings) s.warnings = s.warnings.replace(/^\s*N\/A\s*•?\s*/i, '');
  const warn = s.boxed_warning ? `Boxed warning: "${section(s.boxed_warning, /^boxed warning:?\s*/i, 300)}"` : s.warnings ? `Major warnings: "${section(s.warnings, /^\d*\.?\s*warnings and precautions:?\s*/i, 360)}"` : 'No warnings section was found.';
  const cautions = s.boxed_warning && s.cautions ? ` Other warnings and precautions: "${section(s.cautions, /^\d*\.?\s*warnings(?: and precautions)?:?\s*/i, 420).replace(/\s*•\s*/g, ' ').trim()}"` : '';
  const byMaker = label.others?.length ? ` Labels under this name come from several makers and repackagers, each with its own effective date (for example ${label.others.slice(0, 3).map((x) => `${x.maker} ${x.date}`).join('; ')}).` : '';
  const brandOwn = named && original && original.set_id !== label.set_id && original.brand && !original.brand.toLowerCase().includes(product.toLowerCase().split(/\s+/)[0]) ? ` A brand-name label of the same substance, ${original.brand} (${original.manufacturer}), is effective ${original.label_effective}.` : '';
  const body = `The current FDA label for ${label.brand ?? asked} gives: ${facts}.${byMaker}${brandOwn} Indications: "${s.indications ? section(s.indications, /^\d*\.?\s*indications? (?:and|&) usage:?\s*/i, 700) : 'not stated'}" ${warn}${cautions}${s.contraindications ? ` Contraindications: "${section(s.contraindications, /^\d*\.?\s*contraindications:?\s*/i, 360)}"` : ''} Source: the label on DailyMed (openFDA drug/label); not dosing advice.`;

  const verdict = routeWrong ? 'False' : 'True';
  const lead = routeWrong
    ? `The request's route is wrong: the label's route of administration is ${route}, not ${claimedRoutes.join(' or ')}.`
    : `The official FDA label for ${label.brand ?? asked} exists and states the following.`;
  const reasoning = `${lead} ${body}`;
  return { claim, verdict, brief: clip(`${verdict}: FDA label, ${label.brand ?? asked}`, 80), answer: `${verdict}. ${reasoning}`, reasoning, sources: [label.url, ...(brandOwn ? [original.url] : [])], noRewrite: true };
}

export const BOXED_CLAIM = /\bblack[- ]?box(?:ed)?\b|\bboxed warnings?\b/i;
const SET_ID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i;
const CARRY = '(?:carr(?:y|ies|ied)|ha(?:s|ve|d)|includes?|contains?|bears?|comes? with|does|do|is|are|was|lacks?|lacked|omits?|omitted|leaves? out|misses|missing|mentions?|states?|shows?|features?|displays?|warns?|fails?)';
const NOT_THERE = /\b(?:no|not|never|without|lack(?:s|ed|ing)?|omit(?:s|ted|ting)?|leaves? out|miss(?:es|ing)|absent|free of|fail(?:s|ed)? to|\w+n['’]t)\b/gi;
// "any bleeding boxed warning": the topic may stand before the words
const BEFORE = /\b(?:any|an?|the|its|no)\s+((?:(?!(?:any|an?|the|its|no)\b)[a-z][\w-]*\s+){1,4}?)(?:black[- ]?box(?:ed)?|boxed)\b/i;
const EMPTY = /^(?:(?:fda|us|u\.s\.|current|official|formal|specific|required|mandatory|such|single|new|prominent|federal|own|label(?:l?ing)?)\s*)+$/i;

/** The medicine whose label is asked about, the wording most likely to hold it first. */
export function boxedSubject(claim) {
  const t = claim.replace(/\([^)]*\)/g, ' ').replace(/\b(?:20\d{6}|20\d\d-\d\d-\d\d)\b/g, ' ').replace(/\s+/g, ' ').trim()
    .replace(/^(?:the\s+)?(?:(?:current|official|us|u\.s\.|fda|oral|injectable|topical|intravenous|subcutaneous|generic|brand-name)\s+)+(?=[a-z])/i, '');
  const m = t.match(/\blabel(?:l?ing)?\s+(?:for|of)\s+(?:the\s+)?([A-Za-z][\w -]*?)(?=\s+(?:currently\s+)?(?:carr|has|have|include|contain|bear|come|does|do|is|lack|omit|leav|miss|mention|state|show|featur|display|warn|fail)|[,.;:?]|$)/i)
    ?? t.match(new RegExp(`^(?:(?:does|do|is|true or false:?)\\s+)?(?:the\\s+)?([A-Za-z][\\w-]*(?: [a-z][\\w-]*)?)(?:['’]s\\b.*?)?\\s+(?:currently |label |labels )*${CARRY}\\b`, 'i'))
    ?? t.match(/\bboxed? warning (?:for|on)\s+([A-Za-z][\w-]*)/i);
  return m?.[1].replace(/\b(?:tablets?|capsules?|injections?|label)\b/gi, '').trim() || null;
}

/** Whether a US label carries a boxed warning, read off that label; null when it cannot be told. */
export async function boxedCheck(claim) {
  const id = claim.match(SET_ID)?.[0];
  const name = boxedSubject(claim);
  const want = ['boxed_warning'];
  // the form named is the label read: tablets are not judged on an injection's label
  const route = /\b(?:oral|tablets?|capsules?)\b/i.test(claim) ? 'ORAL' : /\bintravenous\b/i.test(claim) ? 'INTRAVENOUS' : /\btopical\b/i.test(claim) ? 'TOPICAL' : null;
  // a label named by its date ("label (20250617)") is that version, when it is still the one on file
  const date = claim.match(/\b(20\d\d)-?([01]\d)-?([0-3]\d)\b(?!-)/) && !/\bas of\b/i.test(claim) ? claim.match(/\b(20\d\d)-?([01]\d)-?([0-3]\d)\b/).slice(1).join('') : null;
  const dated = !id && name && date ? await fdaLabelDated(name, date, want).catch(() => null) : null;
  const label = id ? await fdaLabelById(id, want) : dated ?? (name ? (route && await fdaLabel(name, want, { reference: true, route })) || await fdaLabel(name, want, { reference: true }) : null);
  if (!label) return null;
  const called = `${label.brand ?? ''} ${label.generic ?? ''}`.toLowerCase();
  // the id given belongs to another medicine than the one named: not a yes-or-no on this label
  if (id && name && called.trim() && !name.toLowerCase().split(/\s+/).some((w) => w.length > 3 && called.includes(w))) return null;
  const text = label.sections.boxed_warning;
  // what the warning is said to be about has to be in it
  const about = claim.match(/\b(?:black[- ]?box(?:ed)?|boxed)(?: warnings?)?\s+(?:for|about|of|on|regarding|against|concerning)\s+(.+?)(?=\s+(?:as of|in|since)\b|[.;?]|$)/i)?.[1]
    ?? [claim.match(BEFORE)?.[1].trim()].find((x) => x && !EMPTY.test(x));
  if (about && text && !(name && about.toLowerCase().startsWith(name.toLowerCase())) && !coverage(about, text)?.covered) return null;
  // "does not omit" says that it is there
  const negated = (claim.match(NOT_THERE) ?? []).length % 2 === 1;
  const verdict = Boolean(text) === !negated ? 'True' : 'False';
  const who = label.brand ?? name ?? 'this medicine';
  const facts = [label.manufacturer ? `labeler ${label.manufacturer}` : null, label.route ? `route ${label.route.toLowerCase()}` : null, label.set_id ? `set id ${label.set_id}` : null, label.label_effective ? `label effective ${label.label_effective}` : null].filter(Boolean).join('; ');
  const quote = text ? clip(text.replace(/\[see [^\]]*\]\s*\.?/gi, '').replace(/\(\s*\d+(?:\.\d+)?\s*\)/g, '').replace(/\s+([.,;:])/g, '$1').replace(/\s+/g, ' ').trim(), 420) : null;
  const reasoning = `${text ? `The ${dated ? '' : 'current '}US FDA label for ${who} carries a boxed ("black box") warning. It reads: "${quote}"` : `The ${dated ? '' : 'current '}US FDA label for ${who} has no boxed ("black box") warning section.`} (${facts}). Source: the label on DailyMed, read through openFDA.`;
  return { claim, verdict, brief: clip(`${verdict}: ${who} label ${text ? 'has' : 'has no'} boxed warning`, 80), answer: `${verdict}. ${reasoning}`, reasoning, sources: [label.url], noRewrite: true };
}
