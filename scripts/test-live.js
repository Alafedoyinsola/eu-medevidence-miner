// Live end-to-end check: starts the miner, asks every endpoint real questions against the live
// registers, and checks the answers. `npm run test:live` (or BASE_URL=https://... to test a deployment).
import { buildServer } from '../src/server.js';

let base = process.env.BASE_URL;
let server;
if (!base) {
  server = buildServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
}

// ISRCTN down: ClinicalTrials.gov must have answered in its place
const standIn = (b) => /ISRCTN/.test(b.partial ?? '') && /read in its place: \d+ trial/.test(b.answer);

const ALL = [
  // RESEARCH_QUERY_GENERAL
  { path: '/trials', q: { question: 'Find registered phase II and III trials for type 2 diabetes in the UK and Germany' },
    check: (b) => b.ctis?.count > 0 && (b.isrctn?.count > 0 || standIn(b)) && b.ctis.trials.every((t) => t.countries.includes('Germany') && t.phases.some((p) => p === 2 || p === 3)) && (b.isrctn?.trials ?? []).every((t) => t.countries.some((c) => /united kingdom|england|scotland|wales|northern ireland/i.test(c))) && b.brief.length <= 80 },
  { path: '/trials', q: { question: 'Recruiting phase 3 trials of semaglutide in Poland' },
    check: (b) => b.ctis && b.ctis.trials.every((t) => t.status === 'Ongoing, recruiting' && t.countries.includes('Poland')) },
  { path: '/trials', q: { question: 'clinical trials for cystic fibrosis in Scotland' },
    check: (b) => b.ctis === null && (b.isrctn || standIn(b)) && b.answer.includes('not in CTIS') },
  { path: '/trials', q: { question: 'trials in Germany' }, check: (b) => b.counts?.ctis?.[0]?.all > 0 },
  // CONTENT_EXTRACTION_GENERAL
  { path: '/label', q: { content: 'Ozempic', fields: 'indications, contraindications, boxed warning, authorisation status' },
    check: (b) => b.eu?.status === 'Authorised' && b.eu.smpc?.sections?.contraindications && b.us?.sections?.contraindications && b.differences.some((d) => /boxed warning/i.test(d)) && b.brief.length <= 80 },
  { path: '/label', q: { content: 'https://www.ema.europa.eu/en/medicines/human/EPAR/keytruda', fields: 'indications, contraindications' },
    check: (b) => b.eu?.name === 'Keytruda' && b.eu.smpc?.sections?.indications },
  { path: '/label', q: { content: 'metformin 500 mg tablets', fields: 'contraindications' },
    check: (b) => b.eu === null && b.us && /not a centrally authorised/.test(b.content) },
  { path: '/label', q: { content: 'zzqxnotadrug', fields: 'indications' }, status: 404 },
  // FACT_CHECK_GENERAL
  { path: '/authorisation', q: { claim: 'Ozempic is authorised in the EU for type 2 diabetes' }, check: (b) => b.verdict === 'True' },
  { path: '/authorisation', q: { claim: 'Ozempic is authorised in the EU for weight loss in adolescents' }, check: (b) => ['False', 'Mostly False', 'Mixed'].includes(b.verdict) },
  { path: '/authorisation', q: { claim: 'Ozempic has been withdrawn from the EU market' }, check: (b) => b.verdict === 'False' },
  { path: '/authorisation', q: { claim: 'Ozempic was approved in the EU in 2018' }, check: (b) => b.verdict === 'True' },
  { path: '/authorisation', q: { claim: 'Keytruda is an orphan medicine in the EU' }, check: (b) => b.verdict === 'False' },
  { path: '/authorisation', q: { claim: 'Ozempic is approved by the FDA' }, check: (b) => b.verdict === 'True' },
  { path: '/authorisation', q: { claim: 'Vitamin water cures colds' }, check: (b) => ['False', 'Unverified'].includes(b.verdict) },
];

// PART=1/3 runs every third case, so the parts can run side by side
const [part, of] = (process.env.PART ?? '1/1').split('/').map(Number);
const CASES = ALL.filter((_, i) => i % of === part - 1);
let pass = 0;
for (const c of CASES) {
  const url = `${base}${c.path}?${new URLSearchParams(c.q)}`;
  const t0 = Date.now();
  let status = 0;
  let body;
  try {
    const res = await fetch(url);
    status = res.status;
    body = await res.json();
  } catch (err) {
    body = { error: err.message };
  }
  const ok = c.status ? status === c.status : status === 200 && c.check(body);
  if (ok) pass++;
  const summary = body.brief ?? body.verdict ?? body.error ?? '';
  console.log(`${ok ? 'PASS' : 'FAIL'} ${status} ${String(Date.now() - t0).padStart(5)}ms ${c.path} ${JSON.stringify(c.q).slice(0, 90)}\n     -> ${summary}`);
  if (!ok || process.env.VERBOSE) console.log(JSON.stringify(body, null, 2).slice(0, 3000));
}
console.log(`\n${pass}/${CASES.length} passed`);
server?.close();
process.exit(pass === CASES.length ? 0 : 1);
