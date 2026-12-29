import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHit, parseProtocol, parseResults } from '../src/sources/euctr.js';
import { describe, EUDRACT_RE } from '../src/intents/eudractlookup.js';

const TEXT = `A.3 Full title of the trial: A PLACEBO-CONTROLLED STUDY OF A VACCINE IN HEALTHY PREGNANT WOMEN
A.3 Full title of the trial (es): ESTUDIO
A.4.1 Sponsor's protocol code number: X1
B.1.1 Name of Sponsor: Example SE
B.1.3.4\tCountry: Germany
E.1.1 Medical condition(s) being investigated: Protection against COVID-19
E.2.1 Main objective of the trial: Primary:
to describe safety
E.7.2 Therapeutic exploratory (Phase II): Yes
E.7.3 Therapeutic confirmatory (Phase III): Yes
E.8.1 Controlled: Yes
E.8.1.1 Randomised: Yes
E.8.1.2 Open: No
E.8.1.7.1 Other trial design description: Observer blind
E.8.2.2 Placebo: Yes
E.8.2.4 Number of treatment arms in the trial: 2
F.1.1 Trial has subjects under 18: Yes
F.1.1 Number of subjects for this age range: 4000
F.1.2 Adults (18-64 years): Yes
F.1.3 Elderly (>=65 years): No
F.2.1 Female: Yes
F.2.2 Male: No
F.3.1 Healthy volunteers: Yes
F.3.2 Patients: No
F.3.3.3 Pregnant women: Yes
F.4.2.2 In the whole clinical trial: 4000`;

test('a EudraCT number is told apart from a CTIS number', () => {
  assert.deepEqual('EudraCT 2020-005444-35 (Spain)'.match(EUDRACT_RE), ['2020-005444-35']);
  assert.equal('EU trial 2024-515539-31-00'.match(EUDRACT_RE), null);
});

test('the search page gives the countries, their status and whether results are posted', () => {
  const hit = parseHit('<a href="/ctr-search/trial/2020-005444-35/ES">ES</a> <span>(Completed)</span> <a href="/ctr-search/trial/2020-005444-35/results">View results</a>', '2020-005444-35');
  assert.deepEqual(hit, { states: [{ code: 'ES', status: 'Completed' }], results: true });
  assert.deepEqual(parseHit('Query did not match any studies.', '2020-005444-35'), { states: [], results: false });
});

test('a protocol record is told with title, sponsor, people, design, phase and results', () => {
  const protocol = parseProtocol(TEXT);
  assert.equal(protocol.get('E.2.1'), 'Primary: to describe safety');
  assert.equal(protocol.get('F.1.1'), 'Yes');
  const r = { id: '2020-005444-35', states: [{ code: 'ES', status: 'Completed' }], state: { code: 'ES' }, protocol, results: { first: '30 Jul 2023', version: '11 Jul 2024', ended: '22 Jul 2022', enrolled: '726' }, url: 'U', results_url: 'R' };
  const said = describe(r, 'title, sponsor, population, design, phase, results?', ['DE']);
  for (const re of [/HEALTHY PREGNANT WOMEN/, /Sponsor: Example SE \(Germany\)/, /adults \(18-64 years\)/, /female only/, /healthy volunteers: Yes; patients: No/, /pregnant women/, /randomised, controlled, observer blind, compared with placebo, 2 treatment arms/, /Phase II .* and Phase III/, /Results: posted .*30 Jul 2023.*726 participants/, /holds no record from Germany/]) assert.match(said, re);
  assert.match(describe({ ...r, results: null, results_url: null }, 'q'), /Results: none posted/);
});

test('dates and enrolment are read from the results page', () => {
  assert.deepEqual(parseResults('<td>Global end of trial date</td><td>22 Jul 2022</td><td>First version publication date</td><td>30 Jul 2023</td><td>Worldwide total number of subjects</td><td>726</td>'), { version: null, first: '30 Jul 2023', ended: '22 Jul 2022', enrolled: '726' });
});
