// Claims about US FDA approval, checked against Drugs@FDA (approval dates, marketing status) and,
// for "approved for X", the indication section of the current FDA label.
import { clip } from '../http.js';
import { fdaApprovals, fdaLabel } from '../sources/us.js';
import { coverage } from './coverage.js';

// "in the US" alone is not about the FDA ("Inflation in the US reached 9.1%"): it needs an approval word
export const FDA_CLAIM = /\b(fda|food and drug administration|u\.?s\.? (?:regulators?|approval))\b|\b(?:approv|licens|authori[sz])\w*\b.{0,60}\bin the (?:us|u\.s\.|united states)\b/i;
const NEG = /\b(not|never|no longer|isn't|is not|hasn't|has not|wasn't|was not|without|yet to be|unapproved)\b/i;

/** The medicine a claim is about: "X was approved by the FDA ..." or "the FDA approved X ...". */
export function fdaSubject(claim) {
  const c = claim.replace(/["“”']/g, '').trim();
  let m = c.match(/\b(?:fda|food and drug administration)\s+(?:has\s+|had\s+)?(?:never\s+|not\s+)?(?:approved|cleared|authori[sz]ed|licensed|rejected|refused)\s+(.+?)(?=\s+(?:in|for|to|as|on|back|since|during|after|before)\b|[.,;]|$)/i);
  if (m) return m[1];
  m = c.match(/^(.+?)\s+(?:was|is|has been|have been|were|are|got|received|has|had|isn't|wasn't|hasn't)\b/i);
  if (m) return m[1];
  return null;
}

const cleanName = (s) => s.replace(/^(?:the\s+)?(?:drug|medicine|medication|vaccine|weight-loss drug|diabetes drug)\s+/i, '').replace(/^the\s+/i, '').trim();

export async function fdaCheck(claim, unverified) {
  const raw = fdaSubject(claim);
  const name = raw && cleanName(raw);
  if (!name || name.split(/\s+/).length > 5) return unverified('The claim is about the FDA, but no medicine could be read from it.', ['https://www.accessdata.fda.gov/scripts/cder/daf/']);
  const found = await fdaApprovals(name);
  const negated = NEG.test(claim);
  const sources = [];
  if (!found) {
    // Drugs@FDA lists every approved NDA/ANDA/BLA drug; an unknown name is not proof of non-approval
    return unverified(`"${name}" is not in Drugs@FDA under that brand or ingredient name. Biologics licensed by CBER (most vaccines, blood products) and devices are not listed there, so this is not evidence either way.`, ['https://www.accessdata.fda.gov/scripts/cder/daf/']);
  }
  sources.push(found.url);
  const apps = found.apps;
  const approvedApps = apps.filter((a) => a.approved_on);
  const first = approvedApps[0];
  const results = [];

  const yearM = claim.match(/\b(in|since|from|by)\s+((?:19|20)\d{2})\b/i);
  const wantsWithdrawn = /\b(withdrawn|discontinued|pulled|banned|revoked|taken off the market)\b/i.test(claim);
  const indM = claim.match(/\b(?:for|to treat|in the treatment of|treating|against|indicated (?:for|in))\s+(.+?)(?:\s+(?:in|since|from)\s+(?:the\s+)?(?:us|u\.s\.|united states|\d{4})\b|[.;]|$)/i);

  if (wantsWithdrawn) {
    const allGone = apps.every((a) => a.statuses.every((s) => /discontinued/i.test(s)));
    results.push({ key: 'withdrawn', ok: allGone === !negated, detail: `marketing status: ${apps.slice(0, 4).map((a) => `${a.application} ${a.brands.slice(0, 2).join('/')}: ${a.statuses.join('/')}`).join('; ')}` });
  } else {
    results.push({ key: 'approved', ok: Boolean(first) === !negated, detail: first ? `first FDA approval ${first.approved_on} (${first.application}, ${first.sponsor}, ${first.brands.slice(0, 3).join('/')})` : 'no approved application listed' });
  }

  if (yearM && first) {
    const y = yearM[2];
    const years = approvedApps.map((a) => a.approved_on.slice(0, 4));
    const ok = /since|by/i.test(yearM[1]) ? years[0] <= y : found.by === 'brand' ? years[0] === y : years.includes(y);
    results.push({ key: 'year', ok, detail: `original approval${approvedApps.length > 1 ? 's' : ''}: ${approvedApps.slice(0, 4).map((a) => `${a.application} ${a.approved_on}`).join(', ')}` });
  }

  if (indM && first && !wantsWithdrawn) {
    const label = await fdaLabel(name, ['indications']).catch(() => null);
    const text = label?.sections?.indications;
    if (text) {
      sources.push(label.url);
      const cov = coverage(indM[1], text);
      if (cov) results.push({ key: 'indication', ok: cov.covered === !negated, partialOnly: !cov.covered && cov.partial, otherKind: !cov.kind, detail: `FDA label indications (${label.brand ?? name}): "${clip(text, 240)}"`, phrase: cov.phrase });
    }
  }

  // "not approved for X" denies that use, not that the medicine was ever approved
  const use = results.find((r) => r.key === 'indication');
  if (negated && use) for (const r of results) if (r.key === 'approved') r.ok = use.ok;
  const okCount = results.filter((r) => r.ok).length;
  let verdict;
  if (okCount === results.length) verdict = results.some((r) => r.partialOnly && !r.otherKind) ? 'Mostly True' : 'True';
  else if (okCount === 0) verdict = 'False';
  // "approved for type 1 diabetes" when the label says type 2: the claim is that approval, and it does not exist
  else if (!negated && results.some((r) => r.key === 'indication' && !r.ok && r.otherKind)) verdict = 'False';
  // approved, but in another year or for another indication: the specific claim is wrong
  else verdict = results.find((r) => r.key === 'approved')?.ok ? 'Mostly False' : 'Mixed';

  const lines = results.map((r) => `${r.ok ? 'Holds' : 'Does not hold'}: ${r.key}${r.phrase ? ` ("${r.phrase}")` : ''} - ${r.detail}.`);
  const reasoning = `Checked against Drugs@FDA (openFDA), matching "${name}" by ${found.by}. ${lines.join(' ')}`;
  return { claim, verdict, brief: clip(`${verdict}: ${name}, Drugs@FDA`, 80), answer: `${verdict}. ${reasoning}`, reasoning, sources, medicine: name, checks: results };
}
