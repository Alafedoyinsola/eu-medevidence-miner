import { test } from 'node:test';
import assert from 'node:assert/strict';
import { asksForEvidence, evidenceTerms, topicOf } from '../src/intents/literature.js';
import { parseTrialQuestion } from '../src/parse.js';

test('answering instructions are removed from the topic', () => {
  const q = 'What is the evidence on whether daily aspirin prevents heart attacks? Please cite the PMIDs. Keep it short.';
  assert.equal(topicOf(q), 'daily aspirin prevents heart attacks?');
});

test('search words keep the subject and drop question words', () => {
  assert.deepEqual(evidenceTerms('Does vitamin D supplementation reduce fractures in older adults?'), ['vitamin d', 'supplementation', 'fractures', 'older']);
  assert.deepEqual(evidenceTerms('Is there evidence that zinc shortens the common cold?'), ['zinc', 'shortens', 'common', 'cold']);
});

test('evidence questions and registry questions are told apart', () => {
  assert.ok(asksForEvidence('Does acupuncture reduce migraine frequency?'));
  assert.ok(asksForEvidence('What do meta-analyses show about metformin and cancer incidence?'));
  assert.ok(!asksForEvidence('Find registered phase III trials for psoriasis in Germany'));
  assert.ok(!asksForEvidence('Which trials are recruiting for asthma in Spain?'));
  assert.ok(!asksForEvidence('Who won the 2018 World Cup?'));
});

test('the trial condition is read from the topic, not the instructions', () => {
  const q = topicOf('What is the evidence-based answer regarding whether yoga improves back pain? Include the study identifiers.');
  assert.equal(parseTrialQuestion(q).condition, 'yoga improves back pain');
});

import { summarise } from '../src/intents/literature.js';
const lit = { articles: [{ pmid: '111', year: '2020', kind: 'randomised controlled trial', title: 'Zinc for colds', abstract: 'Zinc shortened colds by one day.', conclusion: '' }] };
const reply = (answer) => async () => JSON.stringify({ answer });

test('a model summary is kept only when it cites the given PMIDs', async () => {
  assert.equal(await summarise('Does zinc shorten colds?', lit, reply('In one randomised trial zinc shortened colds by about one day [PMID 111].')), 'In one randomised trial zinc shortened colds by about one day [PMID 111].');
  assert.equal(await summarise('Does zinc shorten colds?', lit, reply('Zinc shortened colds by about one day [PMID 999].')), null);
  assert.equal(await summarise('Does zinc shorten colds?', lit, reply('Zinc shortened colds by about one day in trials.')), null);
  assert.equal(await summarise('Does zinc shorten colds?', lit, async () => 'not json'), null);
});

test('"what do randomized trials show about whether" is not a topic', () => {
  assert.equal(topicOf('What do randomized trials show about whether the RTS,S vaccine prevents malaria?'), 'the RTS,S vaccine prevents malaria?');
});

import { groundedAnswer, keyWords } from '../src/intents/background.js';

test('general questions are not mistaken for health-evidence questions', () => {
  assert.ok(!asksForEvidence('How does a heat pump work?'));
  assert.ok(!asksForEvidence('When was the Eiffel Tower completed?'));
  assert.ok(asksForEvidence('Is the shingles vaccine safe for people over 80?'));
});

test('a Wikipedia search uses the question key words', () => {
  assert.equal(keyWords('In which years was the Eiffel Tower built?'), 'Eiffel Tower built');
});

test('a model answer to a general question must cite passages that exist', () => {
  const j = (answer) => JSON.stringify({ answer });
  assert.equal(groundedAnswer(j('The tower was completed in 1889 for the World Fair [1].'), 2), 'The tower was completed in 1889 for the World Fair [1].');
  assert.equal(groundedAnswer(j('The tower was completed in 1889 for the World Fair [3].'), 2), null);
  assert.equal(groundedAnswer(j('The tower was completed in 1889 for the World Fair.'), 2), null);
});

import { designLimits, drugNote, studySentence } from '../src/intents/nctlookup.js';
test('a drug the question names but the study does not give is pointed out, with the limits of its design', () => {
  const s = { given_text: 'Study of samples. Blood sample', about_text: 'Checkpoint inhibitors such as pembrolizumab', interventions: ['Blood sample'], study_type: 'interventional', model: 'single group', masking: 'none', purpose: 'basic science', enrollment: 50, enrollment_type: 'estimated', allocation: 'na', arms: 1 };
  assert.match(drugNote(s, 'Status of NCT00000001 (pembrolizumab lung cancer)?'), /pembrolizumab appears only in the record's description.*interventions are: Blood sample/);
  assert.match(drugNote(s, 'Status of NCT00000001 (nivolumab)?'), /does not mention nivolumab by that name/);
  assert.equal(drugNote({ ...s, given_text: 'Pembrolizumab 200 mg' }, 'Status of NCT00000001 (pembrolizumab)?'), '');
  assert.equal(drugNote(s, 'Status of NCT00000001 and NCT00000002 (nivolumab)?'), '');
  assert.match(designLimits(s), /no control arm.*open label.*basic science.*planned sample is small \(50\)/);
});
const study = { id: 'NCT00000001', title: 'A study', status: 'Recruiting', phases: ['Phase 3'], enrollment: 100, enrollment_type: 'estimated', sponsor: 'Acme', conditions: ['Asthma'], interventions: [], primary_outcomes: [], has_results: false, study_type: 'Interventional', allocation: 'Randomized', masking: 'Double', first_posted: '2024-01-02', last_update: '2025-03-04' };
test('a study answer gives design, update date and limitations when asked', () => {
  const t = studySentence(study, 'Give the status, study design, and last update date for NCT00000001. State evidence limitations clearly.');
  assert.match(t, /design Interventional, Randomized, masking Double/);
  assert.match(t, /last update posted 2025-03-04/);
  assert.match(t, /Limitations: this is the sponsor-entered registry record/);
  assert.doesNotMatch(studySentence(study, 'Status of NCT00000001?'), /Limitations/);
});

import { asksForCohorts, cohortFit, titleQuery, withFigures } from '../src/intents/literature.js';
test('a question on cohort results goes to published studies, searched by its subjects', () => {
  const q = 'Looking at published peer-reviewed studies, what are the quantitative results on cohort associations between periodontitis and incident kidney disease? Cite the source.';
  assert.ok(asksForEvidence(q)); assert.ok(asksForCohorts(q));
  assert.deepEqual(evidenceTerms(q), ['periodontitis', 'kidney', 'disease']);
  assert.equal(titleQuery(evidenceTerms(q)), '(periodontitis[ti]) AND (renal[ti] OR kidney[ti] OR CKD[ti])');
  assert.equal(titleQuery(['zinc']), null);
  assert.ok(!asksForCohorts('Does zinc shorten the common cold?'));
});

test('effect sizes are quoted from the abstract, and cohorts are preferred to genetic studies', () => {
  const a = { title: 'Periodontitis and risk of kidney disease: a cohort study', abstract: 'We followed 900 people. Periodontitis was associated with kidney disease (HR 1.43, 95% CI 1.10-1.85). More work is needed.' };
  assert.equal(withFigures(a), 'Periodontitis was associated with kidney disease (HR 1.43, 95% CI 1.10-1.85).');
  assert.ok(cohortFit(a) > cohortFit({ ...a, title: 'Periodontitis and kidney disease: a Mendelian randomization study' }));
});

test('health questions are told apart, and outside health only papers on the subject itself are kept', async () => {
  const { healthQuestion, onSubject } = await import('../src/intents/literature.js');
  for (const q of ['Do statins reduce mortality?', 'What are the treatment guidelines for type 2 diabetes?', 'Is adalimumab better than etanercept?', 'Does fasting improve insulin sensitivity?', 'Treatments for psoriasis or arthritis']) assert.ok(healthQuestion(q), q);
  for (const q of ['Assess the effectiveness of congestion pricing in reducing urban traffic.', 'Explain the causes of the Great Depression.', 'How does the EU AI Act classify high-risk systems?', 'What are the main causes of coral bleaching?']) assert.ok(!healthQuestion(q), q);
  const a = (title) => ({ title });
  assert.deepEqual(onSubject('Assess the effectiveness of congestion pricing in reducing urban traffic.', [a('Effectiveness of decongestants: a review of nasal congestion'), a('Congestion pricing and urban traffic in London')]).map((x) => x.title), ['Congestion pricing and urban traffic in London']);
});

test('a worldwide trial search leads with the exact phrase, then its last two words', async () => {
  const { worldTrials } = await import('../src/sources/ctgovsearch.js');
  const real = globalThis.fetch;
  globalThis.fetch = async (u) => {
    const term = new URL(u).searchParams.get('query.term');
    return new Response(JSON.stringify({ totalCount: term === '"wing folding"' ? 12 : term.startsWith('"') ? 0 : 900, studies: [] }), { headers: { 'content-type': 'application/json' } });
  };
  try {
    const r = await worldTrials({ term: 'beetle wing folding' });
    assert.deepEqual([r.matched, r.total], ['wing folding', 12]);
    assert.deepEqual([(await worldTrials({ term: 'beetle leg folds' })).total], [900]);
  } finally { globalThis.fetch = real; }
});

import { asksForFigures, describeLiterature, healthQuestion } from '../src/intents/literature.js';
test('a request for an effect size and PMID is searched on its subject, not on its instructions', () => {
  const q = 'Report the statistical effect size and 95% CI for delivery-room intubation rates with assisted ventilation during 120-second delayed cord clamping in extremely preterm infants, and cite the supporting PMID and DOI. State the statistical bounds clearly.';
  assert.ok(asksForFigures(q) && healthQuestion(q));
  assert.doesNotMatch(topicOf(q), /effect size|CI\b|PMID|DOI|bounds|cite/);
  assert.match(topicOf(q), /^delivery-room intubation rates .* extremely preterm infants/);
  assert.doesNotMatch(keyWords(q), /PMID|DOI|statistical/);
  assert.equal(topicOf('What is the hazard ratio for death with statins in dialysis patients?'), 'death with statins in dialysis patients?');
  assert.ok(!asksForFigures('What is CRISPR base editing?'));
});
test('figures on the outcome asked about come first, with the DOI', () => {
  const a = { pmid: '1', doi: '10.1/x', year: '2025', kind: 'primary study', title: 'T', url: 'u', conclusion: 'Less intubation.', abstract: 'Mortality did not differ (OR, 1.10; 95% CI, 0.80-1.50). Growth was similar (OR, 1.01; 95% CI, 0.90-1.20). Intubation was less frequent (OR, 0.52; 95% CI, 0.30-0.89).' };
  const t = describeLiterature({ articles: [a], terms: ['intubation'], cohorts: false, figures: true }).text;
  assert.match(t, /DOI 10\.1\/x/); assert.match(t, /Intubation was less frequent \(OR, 0\.52; 95% CI, 0\.30-0\.89\)/);
});

import { sitesText } from '../src/intents/nctlookup.js';
import { UNNAMED_LABEL } from '../src/intents/factcheck.js';
test('a study answer lists its locations and dates its record when asked', () => {
  const s = { ...study, last_update: '2020-11-20', locations: [{ facility: 'VU Medical Center', city: 'Amsterdam', country: 'Netherlands' }] };
  const t = studySentence(s, 'Give the phase, recruitment status, lead sponsor, and locations for NCT00000001 as of 2026-12-19.');
  assert.match(t, /1 location: VU Medical Center, Amsterdam, Netherlands/); assert.match(t, /last updated on 2020-11-20, so this is also what it said on 2026-12-19/);
  const many = Array.from({ length: 9 }, (_, i) => ({ facility: `H${i}`, city: 'X', country: i < 6 ? 'Spain' : 'Italy' }));
  assert.match(sitesText(many), /^9 locations in 2 countries \(Spain 6, Italy 3\)/);
  assert.match(sitesText([]), /none listed/);
});
test('an FDA label request that names no medicine is told apart from one that does', () => {
  assert.ok(UNNAMED_LABEL.test('confirm the US FDA label generic name, route of administration, labeler, effective date, and primary labeled indication.'));
  assert.ok(!UNNAMED_LABEL.test('confirm the US FDA label generic name, route of administration and indication for Eliquis.'));
  assert.ok(!UNNAMED_LABEL.test('Confirm the FDA label route of administration is oral.'));
});

test('filler words of a question are not searched for', () => {
  assert.deepEqual(evidenceTerms('What is the current consensus in the scientific literature regarding the efficacy of CRISPR-Cas9 gene editing for treating inherited retinal diseases? Please provide citations.'), ['crispr-cas9', 'gene', 'editing', 'inherited', 'retinal', 'diseases']);
  assert.deepEqual(evidenceTerms('What does the scientific literature indicate about the efficacy of mindfulness-based stress reduction (MBSR) for managing chronic pain, and what are the primary mechanisms proposed for its effects? Please cite relevant studies.'), ['mindfulness-based stress reduction', 'chronic', 'pain']);
  assert.deepEqual(evidenceTerms('Do statins help in chronic obstructive pulmonary disease (COPD)?').slice(0, 1), ['chronic obstructive pulmonary disease']);
});

import { broadHealthSubject } from '../src/intents/literature.js';
import { healthReviewsFor } from '../src/sources/pubmed.js';
test('a question on overall health effects names its subject, one on a single outcome does not', () => {
  assert.deepEqual(['What are the health benefits of drinking green tea?', 'What are the benefits of regular exercise?', 'What are the health risks of eating red meat every day?', 'What are the risks and benefits of intermittent fasting?'].map(broadHealthSubject), ['green tea', 'exercise', 'red meat', 'intermittent fasting']);
  for (const q of ['What are the benefits of green tea for weight loss?', 'What are the benefits of statins in older adults with diabetes?', 'What is the capital of France?', 'What are the side effects of metformin?']) assert.equal(broadHealthSubject(q), null, q);
});
test('reviews of all health effects come before narrow trials and animal work', async () => {
  const art = (id, title, type) => `<PubmedArticle><MedlineCitation><PMID>${id}</PMID><Article><Journal><JournalIssue><PubDate><Year>2022</Year></PubDate></JournalIssue><Title>J</Title></Journal><ArticleTitle>${title}</ArticleTitle><Abstract><AbstractText>${'Text of the abstract. '.repeat(15)}</AbstractText></Abstract><PublicationTypeList><PublicationType>${type}</PublicationType></PublicationTypeList></Article></MedlineCitation></PubmedArticle>`;
  const real = globalThis.fetch;
  globalThis.fetch = async (u) => new Response(/esearch/.test(String(u)) ? '{"esearchresult":{"idlist":["1","2","3"]}}' : `<PubmedArticleSet>${art(1, 'Health effects of testleaf in obese men: a randomised trial', 'Randomized Controlled Trial')}${art(2, 'Health effects of testleaf in mice', 'Review')}${art(3, 'Testleaf and human health: an umbrella review of meta-analyses', 'Review')}</PubmedArticleSet>`);
  try { assert.equal((await healthReviewsFor('testleaf'))[0].pmid, '3'); } finally { globalThis.fetch = real; }
});

import { ownUnits } from '../src/units.js';
test('a unit the cited passage never gives is not passed on', () => {
  const ev = [{ title: 'A', text: 'fasting blood glucose (WMD, -1.3, 95% CI -2.09 to -0.51)' }, { title: 'B', text: 'LDL fell by 4.55 mg/dL and glucose by 0.4 mmol L-1' }];
  assert.equal(ownUnits('Glucose fell (WMD = -1.3 mmol/L) [1]. LDL fell by 4.55 mg/dL and glucose by 0.4 mmol/L [2].', ev), 'Glucose fell (WMD = -1.3 (unit not stated)) [1]. LDL fell by 4.55 mg/dL and glucose by 0.4 mmol/L [2].');
});

test('a unit given only for another figure of the same study is not borrowed', () => {
  const ev = [{ title: 'A', text: 'There was an effect on fasting blood glucose (WMD, −1.3, 95% CI −2.09 to −0.51). Cholesterol fell by −4.93 mg/dL.' }];
  assert.equal(ownUnits('Glucose fell (WMD -1.3 mg/dL) and cholesterol fell (WMD -4.93 mg/dL) [1].', ev), 'Glucose fell (WMD -1.3 (unit not stated)) and cholesterol fell (WMD -4.93 mg/dL) [1].');
});

test('a time unit the cited study never gives is not passed on', async () => {
  const ev = [{ title: 'A', text: 'The time for amelioration (MD = -15.84, 95% CI (-17.02, -14.66)) was better.' }, { title: 'B', text: 'Colds were 1.3 days shorter. Mean age was 61.4.' }];
  assert.equal(ownUnits('Symptoms eased –15.84 days sooner [1]. Colds were 1.3 days shorter, at a mean age of 61.4 years [2].\nIt took 12 weeks [1].', ev), 'Symptoms eased –15.84 (unit not stated) sooner [1]. Colds were 1.3 days shorter, at a mean age of 61.4 years [2].\nIt took 12 weeks [1].');
});

test('a study summary does not gain a unit its abstract lacks', async () => {
  const lit = { articles: [{ pmid: '111', year: 2020, kind: 'meta-analysis', title: 'T', abstract: 'Time to relief (MD = -15.84) was better.' }] };
  const said = await summarise('Does X shorten colds?', lit, async () => '{"answer": "A 2020 meta-analysis found relief came 15.84 days sooner with X [PMID 111]."}');
  assert.match(said, /15\.84 \(unit not stated\) sooner/);
});

test('a retracted paper is left out of searches, and said to be retracted when named', async () => {
  const { findArticles, TIERS } = await import('../src/sources/pubmed.js');
  const { paperAnswer } = await import('../src/intents/paperlookup.js');
  const real = globalThis.fetch; const asked = [];
  globalThis.fetch = async (u) => { asked.push(decodeURIComponent(String(u))); return new Response(/esearch/.test(String(u)) ? '{"esearchresult":{"idlist":["777001"],"count":"1"}}' : '<PubmedArticleSet><PubmedArticle><MedlineCitation><PMID>777001</PMID><Article><ArticleTitle>Glimmerol for colds</ArticleTitle><Abstract><AbstractText>Glimmerol helped by 20%.</AbstractText></Abstract><PublicationTypeList><PublicationType>Journal Article</PublicationType><PublicationType>Retracted Publication</PublicationType></PublicationTypeList></Article></MedlineCitation></PubmedArticle></PubmedArticleSet>'); };
  try {
    await findArticles('glimmerol', TIERS[0]);
    assert.ok(asked.some((u) => /esearch.*NOT retracted publication\[pt\]/.test(u)));
    const r = await paperAnswer('What did PMID 777001 find?', null, { pmid: '777001' });
    assert.match(r.answer, /^This paper has been RETRACTED/);
  } finally { globalThis.fetch = real; }
});
