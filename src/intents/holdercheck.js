// Claims about which company holds a medicine's EU marketing authorisation, checked against the holder
// named in EMA's register. Companies are compared without legal forms ("Novo Nordisk" = "Novo Nordisk A/S").
import { norm } from '../sources/ema.js';

export const HOLDER_CLAIM = /\b(?:hold(?:s|ing|er|ers)?|held|MAH|owns?|owned|owner|belongs? to)\b/i;
const LICENCE = /\b(?:licen[sc]es?|authori[sz]ations?|marketing rights|approval|MAH|holder)\b/i;
const FORMS = /\b(?:gmbh|kgaa|ag|kg|co|ltd|limited|inc|incorporated|corp|corporation|plc|llc|lda|s a s|sas|s a r l|sarl|s r l|srl|s p a|spa|s a|sa|b v|bv|n v|nv|a s|ab|aps|oyj|oy|d o o|d a c|dac|eeig|se|unlimited company|company)\b/g;
const PLACES = /\b(?:europe|european|ireland|deutschland|germany|netherlands|nederland|france|belgium|international|global|ma|eu)\b/g;

const tidy = (s) => s.replace(/\s+/g, ' ').trim();
export const companyCore = (s) => { const a = tidy(norm(s).replace(FORMS, ' ')); return tidy(a.replace(PLACES, ' ')) || a || norm(s); };
const has = (hay, needle) => needle && ` ${hay} `.includes(` ${needle} `);

/** The company a claim names as holder, from its wording, or null. */
export function claimedCompany(claim) {
  const NAME = "([A-Z0-9][\\w&.'/-]*(?:[ ,]+(?:[A-Z0-9(&][\\w&.'/()-]*|of|and|de|et))*)";
  const tries = [
    new RegExp(`(?:held|owned) by (?:the company )?${NAME}`),
    new RegExp(`belongs? to (?:the company )?${NAME}`),
    new RegExp(`\\b(?:holder|MAH|owner)\\b[^.?]*?\\b(?:is|as|was)\\s+(?:not\\s+)?(?:the company )?${NAME}`),
    new RegExp(`${NAME}\\s+(?:currently |now |still |does not |no longer )*(?:holds?|owns?|is (?:not )?the (?:\\w+ ){0,5}(?:holder|MAH|owner)|is (?:not )?(?:named|listed))`),
  ];
  for (const re of tries) {
    const m = claim.match(re)?.[1]?.replace(/^(?:The|Company|According to EMA)\s+/i, '').replace(/[.,;?]+$/, '').trim();
    if (m && !/^(?:EMA|EU|The|Who|Which|What|It|Someone|Nobody|No one|Another company|A company|They|European Medicines Agency|European Union)$/i.test(m)) return m;
  }
  return null;
}

/**
 * null when the claim is not about a holder. Otherwise {settled, actual, company, detail}; settled is
 * false when the claim names no company that can be compared.
 */
export function holderCheck(claim, matches, allHolders = []) {
  if (!HOLDER_CLAIM.test(claim) || !LICENCE.test(claim)) return null;
  const meds = matches.filter((m) => m.holder);
  if (!meds.length) return null;
  const detail = `marketing authorisation holder: ${meds.slice(0, 4).map((m) => `${m.name}: ${m.holder}`).join('; ')}`;
  const names = new Set(meds.flatMap((m) => [m.name, m.inn, m.active_substance]).map(norm));
  const text = norm(claim);
  const stated = claimedCompany(claim);
  let company = stated && !names.has(norm(stated)) ? stated : null;
  if (!company) {
    // no clear wording: the longest holder known to the register that the claim mentions
    for (const h of allHolders) {
      const c = companyCore(h);
      if (c.length >= 4 && !names.has(c) && has(text, c) && (!company || c.length > companyCore(company).length)) company = h;
    }
  }
  const actual = meds.some((m) => (company ? companyCore(company) === companyCore(m.holder) : has(text, companyCore(m.holder))));
  if (actual) return { settled: true, actual, company: company ?? meds[0].holder, detail };
  if (!company) return { settled: false, detail };
  // "Janssen" for "Janssen-Cilag International": possibly the same group, so not called false
  const first = companyCore(company).split(' ')[0];
  if (meds.some((m) => companyCore(m.holder).split(' ')[0] === first)) return { settled: false, company, detail };
  return { settled: true, actual: false, company, detail };
}
