import assert from 'node:assert/strict';
import { test } from 'node:test';
import { byTitle, byWords, CRYPTO, parseRecord } from '../src/sources/eprint.js';

test('ePrint titles are found by name, with or without a first part, and never made up', () => {
  assert.equal(byTitle('Nova: Recursive Zero-Knowledge Arguments from Folding Schemes').id, '2021/370');
  assert.equal(byTitle('Halo: Recursive Proof Composition without a Trusted Setup').id, '2019/1021');
  assert.equal(byTitle('A made up paper about nothing at all in particular'), null);
  assert.equal(byTitle('Proof'), null);
});

test('ePrint key words find papers naming at least two of them', () => {
  const top = byWords(['recursive', 'snark', 'proof', 'aggregation', 'rollups']);
  assert.equal(top[0].id, '2012/095');
  assert.deepEqual(byWords(['tortoise', 'marmalade']), []);
});

test('an ePrint record is read from its feed, and only cryptography goes there', () => {
  const p = parseRecord('<dc:identifier>https://eprint.iacr.org/2021/370</dc:identifier><dc:title>Nova &amp; more</dc:title><dc:description>We  introduce $\\ell &gt; 0$.</dc:description>');
  assert.deepEqual(p, { title: 'Nova & more', year: '2021', abstract: 'We introduce $\\ell > 0$.', url: 'https://eprint.iacr.org/2021/370', via: 'IACR ePrint' });
  assert.ok(CRYPTO.test('recursive SNARK proof aggregation for rollups') && !CRYPTO.test('statins and heart disease in adults'));
});
