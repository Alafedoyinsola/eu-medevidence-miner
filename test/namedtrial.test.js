import test from 'node:test';
import assert from 'node:assert/strict';
import { ownPapers, trialNamed } from '../src/intents/namedtrial.js';
import { citedQueries } from '../src/intents/literature.js';
import { workIn } from '../src/intents/background.js';

test('a trial known by its short name is recognised when its results are asked for', () => {
  assert.equal(trialNamed('How did SGLT2 inhibitors affect hospitalisation for heart failure in DAPA-HF?'), 'DAPA-HF');
  assert.equal(trialNamed('What did the SPRINT trial find about intensive blood pressure control?'), 'SPRINT');
  assert.equal(trialNamed('What were the results of KEYNOTE-024 in lung cancer?'), 'KEYNOTE-024');
  assert.equal(trialNamed('What did the EMPEROR-Reduced trial show?'), 'EMPEROR-Reduced');
  for (const q of ['Does GLP-1 therapy reduce weight?', 'How does COVID-19 affect the heart?', 'Did the HIV study show a benefit?', 'Which RCT trials found an effect?', 'Which SPRINT trial sites are recruiting and what results?', 'What did IL-6 blockade show in SARS-CoV-2?', 'Does LDL-C lowering reduce mortality?']) assert.equal(trialNamed(q), null, q);
});

test('only papers that state the name as written are the trial\'s own', () => {
  const text = 'x'.repeat(160);
  const r = [
    { pmid: '1', title: 'Sprint interval training', abstract: `blood pressure ${text}`, cites: 900 },
    { pmid: '2', title: 'Intensive versus standard control', abstract: `blood pressure (Funded by NIH; SPRINT number) ${text}`, cites: 800 },
    { pmid: '3', title: 'SPRINT: design and rationale', abstract: `blood pressure ${text}`, cites: 950 },
  ];
  assert.deepEqual(ownPapers(r, 'SPRINT', ['pressure']).map((x) => x.pmid), ['2']);
});

test('the most cited papers are searched by the subjects in their titles', () => {
  const [all, recent] = citedQueries(['vitamin d', 'supplementation', 'falls', 'older'], 2026);
  assert.match(all, /^TITLE:"vitamin d" AND TITLE:fall\* AND/);
  assert.match(recent, /PUB_YEAR:\[2019 TO 2026\]$/);
  assert.deepEqual(citedQueries(['statins']), []);
});

test('a named film leads to its own article', () => {
  assert.deepEqual(workIn('What nationality is the director of the film Parasite (2019)?'), ['Parasite (2019 film)', 'Parasite (film)', 'Parasite']);
  assert.equal(workIn('Which film won in 1994?'), null);
});
