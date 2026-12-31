import test from 'node:test';
import assert from 'node:assert/strict';
import { irsPage, nearest, pageText } from '../src/sources/irs.js';

test('a claim on US tax is taken to the page of the tax office on its subject', () => {
  assert.match(irsPage('All crypto transactions are taxable events in the United States').url, /virtual-currency/);
  assert.match(irsPage('Lottery winnings are tax-free in the US').url, /tc419/);
  assert.match(irsPage('Americans must pay federal tax on every gift they receive').url, /gift-taxes/);
  assert.equal(irsPage('Lottery winnings are tax-free in the UK'), null);
  assert.equal(irsPage('Bitcoin was launched in the United States in 2009'), null);
  assert.equal(irsPage('The United States taxes tea'), null);
});
test('for a claim on all cases the exception the page names is read', () => {
  const text = pageText('<main><p>Q38. Will I have income if I transfer virtual currency between wallets?</p><p>A38. No. If you transfer virtual currency from a wallet belonging to you to another that also belongs to you, then the transfer is a non-taxable event.</p><p>The U.S. dollar is not a virtual currency, and this line is on something else.</p></main>');
  const said = nearest(text, 'All crypto transactions are taxable events in the United States');
  assert.equal(said.length, 1);
  assert.match(said[0], /non-taxable event/);
});
