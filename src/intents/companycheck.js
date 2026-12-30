// Claims on a figure in a US-listed company's accounts ("goodwill of OceanFirst Financial Corp below $560 million
// at the end of 2022"): the figure is read from the company's own filing, through the SEC's public XBRL data
// service, and compared by arithmetic. No model is involved.
import { cached, clip, getJson } from '../http.js';

// The SEC asks automated clients to name themselves with a contact address. The operator sets it in
// SEC_CONTACT ("Name address@example.org"); without it this check stays off and the SEC is never asked.
const contact = () => process.env.SEC_CONTACT?.trim() || null;
const who = () => ({ 'user-agent': contact() });
const API = 'https://data.sec.gov/api/xbrl';
// what a claim may call it, the tags it is filed under (first that has the date wins), and whether it is a balance on a day
const FIGURES = [
  ['goodwill', /\bgoodwill\b/i, ['Goodwill'], true],
  ['total liabilities', /\btotal liabilities\b/i, ['Liabilities'], true],
  ['total assets', /\btotal assets\b|\bassets\b/i, ['Assets'], true],
  ["shareholders' equity", /\b(?:share|stock)holders?['’]?s?['’]? equity\b|\btotal equity\b|\bbook value of equity\b/i, ['StockholdersEquity', 'StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest'], true],
  ['cash and cash equivalents', /\bcash(?: and (?:cash )?equivalents)?\b(?! flow)/i, ['CashAndCashEquivalentsAtCarryingValue', 'CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents'], true],
  ['total deposits', /\bdeposits\b/i, ['Deposits'], true],
  ['inventory', /\binventor(?:y|ies)\b/i, ['InventoryNet'], true],
  ['long-term debt', /\blong[- ]term debt\b/i, ['LongTermDebt', 'LongTermDebtNoncurrent'], true],
  ['gross profit', /\bgross profits?\b/i, ['GrossProfit'], false],
  ['operating income', /\boperating (?:income|profit)\b/i, ['OperatingIncomeLoss'], false],
  ['research and development expense', /\br\s?&\s?d\b|\bresearch and development\b/i, ['ResearchAndDevelopmentExpense'], false],
  ['net income', /\bnet (?:income|profit|earnings|loss)\b/i, ['NetIncomeLoss', 'ProfitLoss'], false],
  ['revenue', /\brevenues?\b|\bnet sales\b/i, ['RevenueFromContractWithCustomerExcludingAssessedTax', 'Revenues', 'SalesRevenueNet', 'RevenueFromContractWithCustomerIncludingAssessedTax'], false],
];
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const AMOUNT = /(?:US\s?)?\$\s?(\d[\d,]*(?:\.\d+)?)\s*(trillion|billion|million|thousand|bn|mn|tn|[bmk])?\b|\b(\d[\d,]*(?:\.\d+)?)\s*(trillion|billion|million)\s+(?:US )?dollars\b/i;
const SCALE = { t: 1e12, b: 1e9, m: 1e6, k: 1e3 };
const SUFFIX = /\b(?:inc|incorporated|corp|corporation|co|company|companies|plc|ltd|limited|llc|lp|nv|sa|ag|the|group|holdings?)\b/g;
const plain = (s) => String(s).toLowerCase().replace(/['’.]/g, '').replace(/&/g, ' and ').replace(/[^a-z\d]+/g, ' ').trim();
const core = (s) => plain(s).replace(SUFFIX, ' ').replace(/\s+/g, ' ').trim();
const day = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const lastDay = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** { company, figure, amount, digits, compare, year, end, quarter } of a claim, or null when it is not one this check can settle. */
export function parseCompanyClaim(claim) {
  const q = String(claim).replace(/\s+/g, ' ').trim();
  const a = q.match(AMOUNT);
  const fig = FIGURES.find(([, re]) => re.test(q));
  if (!a || !fig || (q.match(new RegExp(AMOUNT.source, 'gi')) ?? []).length !== 1) return null;
  // shares of a total, per-share figures and changes are other questions
  if (/\b(?:per share|percent|market cap\w*|gdp|increase[ds]?|decrease[ds]?|grew|rose|fell|growth|average|forecast\w*|guidance|expected)\b|%/i.test(q)) return null;
  const raw = (a[1] ?? a[3]).replace(/,/g, ''), unit = (a[2] ?? a[4] ?? '')[0]?.toLowerCase();
  const amount = Number(raw) * (unit === 't' && /^th/i.test(a[2] ?? '') ? 1e3 : SCALE[unit] ?? 1);
  const before = q.slice(Math.max(0, a.index - 34), a.index);
  let compare = /\b(?:at least|no less than|not less than|not (?:below|under))\s*$/i.test(before) ? '>='
    : /\b(?:at most|no more than|not more than|up to|not (?:above|over)|did not exceed|not exceed(?:ing)?)\s*$/i.test(before) ? '<='
      : /\b(?:below|under|less than|lower than|fewer than|smaller than)\s*$/i.test(before) ? '<'
        : /\b(?:above|over|more than|greater than|higher than|exceed(?:s|ed|ing)?|in excess of|surpass(?:es|ed)?|topped)\s*$/i.test(before) ? '>' : '=';
  if (compare === '=' && /\b(?:not|never|n't)\b/i.test(q)) return null;
  const months = MONTHS.join('|');
  const dated = q.match(new RegExp(`\\b(${months})\\s+(\\d{1,2}),?\\s+(20\\d\\d)\\b`, 'i')) ?? null;
  const other = q.match(new RegExp(`\\b(\\d{1,2})\\s+(${months})\\s+(20\\d\\d)\\b`, 'i'));
  const iso = q.match(/\b(20\d\d)-(\d\d)-(\d\d)\b/);
  const mon = q.match(new RegExp(`\\bend of (${months}),?\\s+(20\\d\\d)\\b`, 'i'));
  const qu = q.match(/\b(?:q([1-4])|(first|second|third|fourth) quarter)(?: of)?(?: fiscal)?(?: year)?,?\s+(20\d\d)\b/i);
  const m = (s) => MONTHS.indexOf(s.toLowerCase()) + 1;
  const end = dated ? day(dated[3], m(dated[1]), dated[2]) : other ? day(other[3], m(other[2]), other[1]) : iso ? iso[0] : mon ? day(mon[2], m(mon[1]), lastDay(mon[2], m(mon[1]))) : null;
  const quarter = !end && qu ? Number(qu[1] ?? { first: 1, second: 2, third: 3, fourth: 4 }[qu[2].toLowerCase()]) : null;
  const years = [...new Set(q.match(/\b20[012]\d\b/g) ?? [])];
  if (years.length !== 1) return null;
  const year = Number(years[0]);
  // the company: the capitalised name that is not the figure, a month or a question word
  const names = [...q.replace(AMOUNT, ' | ').matchAll(/(?<![\p{L}\d])\p{Lu}[\p{L}\d&.'’-]*(?:\s+(?:(?:of|and|&)\s+)?\p{Lu}[\p{L}\d&.'’-]*)*(?:,?\s+(?:Inc|Corp|Co|Ltd|LLC|plc|N\.V)\b\.?)?/gu)].map((x) => x[0].replace(/['’]s?$/, '').replace(/^(?:Was|Were|Is|Did|Does|Do|Had|Has|The|At|As|In|On|By|For|Of|Total|Goodwill|Revenue|Net|Cash|Fiscal)\s+/i, '').replace(/['’]s\b.*$/, '').trim())
    .filter((x) => x.length > 1 && !new RegExp(`^(?:${months}|was|were|is|did|does|had|has|the|at|as|in|on|by|for|q[1-4]|us|usd|sec|gaap|form|fy|fiscal|total|goodwill|revenues?|net|cash|assets|long|operating|gross|inventory|deposits)\\b`, 'i').test(x));
  if (!names.length) return null;
  return { company: names.sort((x, y) => core(y).length - core(x).length)[0], figure: fig[0], tags: fig[2], instant: fig[3], amount, step: 10 ** -(raw.split('.')[1]?.length ?? 0) * (amount / Number(raw)), about: /\b(?:about|approximately|around|nearly|roughly|almost|some)\s*$/i.test(before), compare, year, end, quarter };
}

/** The filer a name stands for: the same name without "Inc" and the like, else the one filer whose name begins with it. */
export function pickFiler(filers, name) {
  const want = core(name);
  if (!want) return null;
  const exact = filers.filter((f) => plain(f.name) === plain(name));
  if (exact.length === 1) return exact[0];
  const same = filers.filter((f) => core(f.name) === want);
  if (same.length) return same.length === 1 ? same[0] : null;
  const starts = filers.filter((f) => core(f.name).startsWith(`${want} `));
  return starts.length === 1 ? starts[0] : null;
}

const filersOf = (year) => cached(`sec|filers|${year}`, 24 * 3600_000, async () => {
  const last = new Date(Date.now() - 100 * 864e5); // the last year whose fourth quarter has been filed
  const y = Math.min(year, last.getUTCFullYear() - 1);
  const r = await getJson('SEC', `${API}/frames/us-gaap/Assets/USD/CY${y}Q4I.json`, { timeoutMs: 12000, headers: who() });
  return (r.data ?? []).map((x) => ({ name: x.entityName, cik: x.cik }));
});

const days = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / 864e5;
/** The filed value for the date or period a claim names: { val, end, start, form, filed, accn, first } or null. */
export function pickValue(rows, c) {
  let fit;
  if (c.instant) {
    const target = c.end ?? (c.quarter ? day(c.year, c.quarter * 3, lastDay(c.year, c.quarter * 3)) : day(c.year, 12, 31));
    fit = rows.filter((r) => days(r.end, target) <= 8);
    // a company whose books close in another month: its own year end
    if (!fit.length && !c.end && !c.quarter) fit = rows.filter((r) => /^10-K/.test(r.form) && r.end.startsWith(String(c.year)) && r.fp === 'FY');
  } else {
    const long = (r) => days(r.start, r.end);
    if (c.quarter) fit = rows.filter((r) => long(r) > 75 && long(r) < 105 && days(r.end, day(c.year, c.quarter * 3, lastDay(c.year, c.quarter * 3))) <= 8);
    else if (c.end) fit = rows.filter((r) => long(r) > 340 && long(r) < 380 && days(r.end, c.end) <= 8);
    else fit = rows.filter((r) => long(r) > 340 && long(r) < 380 && days(r.end, `${c.year}-12-31`) <= 8 || long(r) > 340 && long(r) < 380 && /^10-K/.test(r.form) && r.end.startsWith(String(c.year)));
  }
  if (!fit.length) return null;
  const end = fit.map((r) => r.end).sort().at(-1);
  const same = fit.filter((r) => r.end === end).sort((a, b) => a.filed.localeCompare(b.filed));
  return { ...same.at(-1), first: same[0] };
}

const money = (n) => { const v = Math.abs(n), s = n < 0 ? '-' : ''; const f = (x) => x.toLocaleString('en-US', { maximumFractionDigits: 3 }); return s + (v >= 1e12 ? `$${f(v / 1e12)} trillion` : v >= 1e9 ? `$${f(v / 1e9)} billion` : v >= 1e6 ? `$${f(v / 1e6)} million` : `$${f(v)}`); };
/** Does the filed value bear the claim out? A plain amount is met when it is the value rounded as the claim rounds it. */
export function holds(val, c) {
  if (c.compare === '<') return val < c.amount;
  if (c.compare === '>') return val > c.amount;
  if (c.compare === '<=') return val <= c.amount;
  if (c.compare === '>=') return val >= c.amount;
  return Math.abs(val - c.amount) <= Math.max(c.step * 0.51, c.about ? c.amount * 0.03 : 0);
}

export async function companyCheck(claim) {
  if (!contact()) return null;
  const c = parseCompanyClaim(claim);
  if (!c) return null;
  const filer = pickFiler(await filersOf(c.year), c.company);
  if (!filer) return null;
  const cik = String(filer.cik).padStart(10, '0');
  const all = await Promise.all(c.tags.map((t) => cached(`sec|${cik}|${t}`, 12 * 3600_000, () => getJson('SEC', `${API}/companyconcept/CIK${cik}/us-gaap/${t}.json`, { timeoutMs: 8000, headers: who() })).catch(() => null)));
  let hit = null, tag = null;
  for (let i = 0; i < all.length && !hit; i++) { hit = pickValue((all[i]?.units?.USD ?? []).filter((r) => c.instant || r.start), c); tag = c.tags[i]; }
  if (!hit) return null;
  const ok = holds(hit.val, c), verdict = ok ? 'True' : 'False';
  // a later filing changed the figure and the change matters: that is said, not hidden
  const restated = hit.first.val !== hit.val;
  if (restated && holds(hit.first.val, c) !== ok) return null;
  const gap = Math.abs(hit.val - c.amount);
  const when = c.instant ? `on ${hit.end}` : `for the period ${hit.start} to ${hit.end}`;
  const said = c.compare === '=' ? (ok ? `which matches the ${money(c.amount)} claimed` : `not the ${money(c.amount)} claimed`) : hit.val === c.amount ? `exactly ${money(c.amount)}` : `${money(gap)} ${hit.val < c.amount ? 'below' : 'above'} ${money(c.amount)}`;
  const url = `https://www.sec.gov/Archives/edgar/data/${filer.cik}/${hit.first.accn.replace(/-/g, '')}/`;
  const reasoning = `${filer.name} reported ${c.figure} of ${money(hit.val)} ($${hit.val.toLocaleString('en-US')}) ${when}, ${said}. The figure is from the company's own accounts, filed with the US Securities and Exchange Commission (Form ${hit.first.form}, filed ${hit.first.filed}, accession ${hit.first.accn}; XBRL item us-gaap:${tag}, CIK ${cik}).${restated ? ` It was first reported as ${money(hit.first.val)} and given as ${money(hit.val)} in a filing of ${hit.filed}.` : hit.filed !== hit.first.filed ? ` A later filing (${hit.filed}) repeats the same figure.` : ''} Compared by arithmetic.`;
  return { claim, verdict, brief: clip(`${verdict}: ${filer.name} ${c.figure} ${money(hit.val)}, ${hit.end}`, 80), answer: `${verdict}. ${reasoning}`, reasoning, sources: [url, `${API}/companyconcept/CIK${cik}/us-gaap/${tag}.json`], noRewrite: true };
}
