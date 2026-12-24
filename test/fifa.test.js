import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describeRanking, fifaQuestion, parseRankings } from '../src/intents/fifaranking.js';

const rows = Array.from({ length: 60 }, (_, i) => `{ "${['Alpha', 'Beta'][i] ?? `Team ${i + 1}`}", ${i + 1}, ${i % 2 ? -1 : 0}, ${2000 - i}.5 },`).join('\n');
const LUA = `data.updated = { day = 25, month = 'November', year =2026 }\ndata.next = { day = 31, month = 'March', year =2027 }\ndata.rankings = {\n${rows}\n}`;

test('the ranking table is read and described', () => {
  const r = parseRankings(LUA);
  assert.equal(r.updated, '25 November 2026'); assert.equal(r.teams.length, 60);
  const said = describeRanking({ ...r, sex: 'men' }, 'Where does Team 41 stand?');
  assert.match(said, /^Alpha is ranked no\. 1 .*25 November 2026, with 2000\.5 points, ahead of Beta/);
  assert.match(said, /Team 41 is ranked no\. 41/);
  assert.equal(parseRankings('data.rankings = {}'), null);
});

test('only questions on the present FIFA ranking use it', () => {
  assert.deepEqual(fifaQuestion('Who has been ranked no. 1 in the latest football rankings announced by fifa?'), { sex: 'men', year: null });
  assert.equal(fifaQuestion("Which team leads the FIFA women's ranking?").sex, 'women');
  assert.equal(fifaQuestion('How is the FIFA ranking calculated?'), null);
  assert.equal(fifaQuestion('Who won the 2022 FIFA World Cup?'), null);
});
