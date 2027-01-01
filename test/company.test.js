import test from 'node:test';
import assert from 'node:assert/strict';
import { holds, parseCompanyClaim, pickFiler, pickValue } from '../src/intents/companycheck.js';

test('a claim on a company figure is read', () => {
  const c = parseCompanyClaim('Was the goodwill of OceanFirst Financial Corp below $560 million at the end of 2022?');
  assert.equal(c.company, 'OceanFirst Financial Corp'); assert.equal(c.figure, 'goodwill'); assert.equal(c.amount, 560e6); assert.equal(c.compare, '<'); assert.equal(c.year, 2022);
  const d = parseCompanyClaim("Apple's total assets were more than $300 billion as of September 24, 2022.");
  assert.deepEqual([d.company, d.figure, d.compare, d.end, d.amount], ['Apple', 'total assets', '>', '2022-09-24', 300e9]);
  const r = parseCompanyClaim('Pfizer Inc. reported revenue of $100.3 billion in 2022.');
  assert.deepEqual([r.company, r.figure, r.compare, r.instant], ['Pfizer Inc.', 'revenue', '=', false]);
  for (const x of ['The Eiffel Tower is taller than the Statue of Liberty.', 'Aspirin reduces heart attacks.', "Tesla's revenue grew 51% to $81.5 billion in 2022.", 'France had a GDP of $2.8 trillion in 2022.']) assert.equal(parseCompanyClaim(x), null, x);
});
test('the filer is the named company, not one that begins alike', () => {
  const f = ['Apple Inc.', 'APPLE HOSPITALITY REIT, INC.', 'APPLE iSPORTS GROUP, INC.', 'OceanFirst Financial Corp.'].map((name, cik) => ({ name, cik }));
  assert.equal(pickFiler(f, 'Apple').name, 'Apple Inc.'); assert.equal(pickFiler(f, 'OceanFirst').cik, 3); assert.equal(pickFiler(f, 'Orange'), null);
});
test('the value is the one for the date, first and last filings kept', () => {
  const row = (end, val, filed, form = '10-K', start) => ({ end, val, filed, form, fp: 'FY', accn: 'a', start });
  const rows = [row('2021-12-31', 500, '2022-02-01'), row('2022-12-31', 506, '2023-02-01'), row('2022-12-31', 506, '2024-02-01')];
  const v = pickValue(rows, { instant: true, year: 2022 });
  assert.equal(v.val, 506); assert.equal(v.first.filed, '2023-02-01');
  assert.equal(pickValue([row('2022-09-24', 352, '2022-10-28')], { instant: true, year: 2022 }).val, 352);
  assert.equal(pickValue([row('2022-12-31', 9, '2023-02-01', '10-K', '2022-10-01'), row('2022-12-31', 81, '2023-02-01', '10-K', '2022-01-01')], { instant: false, year: 2022 }).val, 81);
  assert.ok(holds(506.146e6, { compare: '<', amount: 560e6 })); assert.ok(holds(100.33e9, { compare: '=', amount: 100.3e9, step: 1e8 })); assert.ok(!holds(100.4e9, { compare: '=', amount: 100.3e9, step: 1e8 }));
});

test('without a contact address the SEC is never asked', async () => {
  const { companyCheck } = await import('../src/intents/companycheck.js');
  const real = globalThis.fetch, keep = process.env.SEC_CONTACT; let asked = 0;
  delete process.env.SEC_CONTACT; globalThis.fetch = async () => { asked++; throw new Error('no'); };
  try { assert.equal(await companyCheck('Was the goodwill of OceanFirst Financial Corp below $560 million at the end of 2022?'), null); assert.equal(asked, 0); }
  finally { globalThis.fetch = real; if (keep !== undefined) process.env.SEC_CONTACT = keep; }
});

test('a company with no article is not looked up under "Inc."', async () => {
  const g = await import('../src/intents/general.js');
  const real = globalThis.fetch;
  globalThis.fetch = async (u) => new Response(JSON.stringify(/list=search/.test(String(u)) ? { query: { search: [{ title: 'Inc.' }] } } : /misconceptions/.test(decodeURIComponent(String(u))) ? { query: { pages: [{ title: 'List', extract: 'Sugar does not cause hyperactivity in children, as many controlled studies have shown.' }] } } : { query: { pages: [{ missing: true }] } }));
  try {
    const r = await g.generalCheck('At the end of 2017 the total assets at ACME BRAKE PARTS, INC came to $301 million.', (answer, sources) => ({ verdict: 'Unverified', answer, sources }));
    assert.equal(r.verdict, 'Unverified'); assert.match(r.answer, /accounts of ACME BRAKE PARTS/); assert.ok(!r.sources.some((s) => /Inc/.test(s)));
  } finally { globalThis.fetch = real; }
});
