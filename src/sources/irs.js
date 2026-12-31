// What the US tax office itself says, for claims on what is taxed or deductible in the United States:
// an encyclopaedia seldom states it. Pages are fixed public ones of irs.gov, read live.
import { cached, getText } from '../http.js';

const T = (n) => `https://www.irs.gov/taxtopics/tc${n}`;
const PAGES = [
  [/\b(?:crypto\w*|bitcoin|ether(?:eum)?|virtual currenc\w+|digital (?:assets?|currenc\w+)|nfts?|stablecoins?)\b/i, 'IRS: Frequently asked questions on virtual currency transactions', 'https://www.irs.gov/individuals/international-taxpayers/frequently-asked-questions-on-virtual-currency-transactions'],
  [/\b(?:sell|selling|sale|sold)\b.{0,40}\b(?:home|house|residence)\b|\b(?:home|house)\s+sales?\b/i, 'IRS Topic 701: Sale of your home', T(701)],
  [/\bgifts?\b/i, 'IRS: Frequently asked questions on gift taxes', 'https://www.irs.gov/businesses/small-businesses-self-employed/frequently-asked-questions-on-gift-taxes'],
  [/\b(?:estate|inherit\w*|death) tax|\binherit\w*/i, 'IRS: Estate tax', 'https://www.irs.gov/businesses/small-businesses-self-employed/estate-tax'],
  [/\blife insurance\b/i, 'IRS: Life insurance and disability insurance proceeds', 'https://www.irs.gov/faqs/interest-dividends-other-types-of-income/life-insurance-disability-insurance-proceeds'],
  [/\b(?:lotter\w+|gambl\w+|casino|jackpots?|betting)\b/i, 'IRS Topic 419: Gambling income and losses', T(419)],
  [/\bstudent loans?\b/i, 'IRS Topic 456: Student loan interest deduction', T(456)],
  [/\b(?:cancell?ed|forgiven)\b.{0,20}\b(?:debts?|loans?)\b|\bdebt (?:cancellation|forgiveness)\b/i, 'IRS Topic 431: Canceled debt', T(431)],
  [/\bself-employ\w*|\bfreelanc\w*/i, 'IRS Topic 554: Self-employment tax', T(554)],
  [/\bsocial security\b.{0,60}\b(?:benefits?|retire\w*)\b|\bbenefits?\b.{0,40}\bsocial security\b/i, 'IRS Topic 423: Social Security benefits', T(423)],
  [/\b(?:payroll|fica|medicare|social security) (?:tax\w*|withholding)\b/i, 'IRS Topic 751: Social Security and Medicare withholding rates', T(751)],
  [/\bunemployment\b/i, 'IRS Topic 418: Unemployment compensation', T(418)],
  [/\bcharit\w+|\bdonat\w+/i, 'IRS Topic 506: Charitable contributions', T(506)],
  [/\bmedical (?:and dental )?(?:expenses?|bills?|costs?)\b/i, 'IRS Topic 502: Medical and dental expenses', T(502)],
  [/\b(?:iras?|individual retirement)\b/i, 'IRS Topic 451: Individual retirement arrangements', T(451)],
  [/\bbarter\w*/i, 'IRS Topic 420: Bartering income', T(420)],
  [/\btips\b/i, 'IRS Topic 761: Tips', T(761)],
  [/\bdividends?\b/i, 'IRS Topic 404: Dividends', T(404)],
  [/\bcapital (?:gains?|loss(?:es)?)\b|\b(?:stocks?|shares)\b/i, 'IRS Topic 409: Capital gains and losses', T(409)],
  [/\binterest (?:income|earned|received)\b|\bsavings account\b/i, 'IRS Topic 403: Interest received', T(403)],
  [/\bstandard deduction\b|\bitemi[sz]\w+/i, 'IRS Topic 501: Should I itemize?', T(501)],
];

/** The page on what a claim says about US federal tax, or null when it is not such a claim. */
export function irsPage(claim) {
  const c = String(claim);
  if (!/\b(?:tax(?:es|ed|able|ation|payers?|-free)?|nontaxable|deduct\w*|irs)\b/i.test(c) || !/\b(?:U\.?S\.?A?\b|United States|America\w*|IRS|Internal Revenue|federal)/.test(c)) return null;
  const hit = PAGES.find(([re]) => re.test(c));
  return hit ? { title: hit[1], url: hit[2] } : null;
}

const NAMED = { amp: '&', nbsp: ' ', quot: '"', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', ndash: '–', mdash: '—', lt: '<', gt: '>', sect: '§' };
export const pageText = (html) => (html.match(/<main[\s>][\s\S]*<\/main>/)?.[0] ?? html).replace(/<(script|style|nav|form)\b[\s\S]*?<\/\1>/g, ' ').replace(/<\/(?:p|li|h\d|div|td|th)>/g, '\n').replace(/<[^>]+>/g, ' ')
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d))).replace(/&(\w+);/g, (m, n) => NAMED[n] ?? m).replace(/[ \t\r\u00a0]+/g, ' ');

const SMALL = new Set(['all', 'the', 'are', 'and', 'for', 'you', 'your', 'any', 'every', 'united', 'states', 'under', 'with', 'must', 'pay', 'they', 'not', 'from', 'that', 'this', 'federal', 'american', 'americans', 'always', 'never', 'have', 'has']);
/** The sentences of a page nearest the claim; for a claim on all cases, first those that name an exception. */
export function nearest(text, claim, max = 6) {
  const want = [...new Set((String(claim).toLowerCase().match(/[a-z]{3,}/g) ?? []).filter((w) => !SMALL.has(w)).map((w) => (w.startsWith('tax') ? 'tax' : w.slice(0, 6))))];
  const all = /\b(?:all|every|any|always|never|no|none|only|each)\b/i.test(claim);
  const list = text.split(/\n+/).flatMap((l) => l.split(/(?<!\b(?:U\.S|No|Pub|Sec|e\.g|i\.e))(?<=[.?!])\s+(?=[A-Z“])/)).map((s) => s.trim()).filter((s) => s.length > 45 && s.length < 600 && !/^(?:Q\d+\.|For more information|See )/.test(s) && !/\?$/.test(s));
  const scored = [...new Set(list)].map((s, i) => { const low = s.toLowerCase(); return { s, i, n: want.filter((w) => low.includes(w)).length + (all && /\b(?:non-?taxable|not (?:be )?(?:taxable|taxed|subject|includ\w+|deductible|required|recognize|have to)|exclu\w+|exempt\w*|tax-free|don['’]t)\b/i.test(s) ? 2 : 0) }; });
  return scored.filter((x) => x.n >= 2).sort((a, b) => b.n - a.n || a.i - b.i).slice(0, max).sort((a, b) => a.i - b.i).map((x) => x.s);
}

export async function irsEvidence(claim) {
  const page = irsPage(claim);
  if (!page) return [];
  const text = await cached(`irs|${page.url}`, 24 * 3600_000, async () => pageText(await getText('IRS', page.url, { timeoutMs: 8000 })));
  const said = nearest(text, claim);
  return said.length ? [{ ...page, text: said.join(' … ').slice(0, 1800) }] : [];
}
