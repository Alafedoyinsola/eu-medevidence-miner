import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseCitation } from '../src/intents/citation.js';
import { parseRfc, rfcCheck, sameAuthor } from '../src/intents/rfc.js';

const RECORDS = {
  1756: { title: 'Remote Write Protocol - Version 1.0', authors: ['T. Rinne'], pub_date: 'January 1995', status: 'EXPERIMENTAL', pub_status: 'EXPERIMENTAL', obsoletes: [], obsoleted_by: [], updates: [], updated_by: [] },
  793: { title: 'Transmission Control Protocol', authors: ['J. Postel'], pub_date: 'September 1981', status: 'INTERNET STANDARD', pub_status: 'INTERNET STANDARD', obsoletes: ['RFC761'], obsoleted_by: ['RFC9293'], updates: [], updated_by: [] },
  9110: { title: 'HTTP Semantics', authors: ['R. Fielding, Ed.', 'M. Nottingham, Ed.', 'J. Reschke, Ed.'], pub_date: 'June 2022', status: 'INTERNET STANDARD', pub_status: 'INTERNET STANDARD', obsoletes: [], obsoleted_by: [], updates: [], updated_by: [] },
};
const ask = (q) => rfcCheck(q, async (id) => RECORDS[id]);
const verdict = async (q) => (await ask(q))?.verdict ?? null;

test('every part of a claim on an RFC is compared with its record', async () => {
  const q = (who, when = 'January 1995', status = 'EXPERIMENTAL') => `RFC 1756 (10.17487/RFC1756): is "Remote Write Protocol - Version 1.0" credited to ${who}, dated ${when}, with status ${status}?`;
  assert.deepEqual(parseRfc(q('G. Mansfield')), { id: '1756', title: 'Remote Write Protocol - Version 1.0', authors: ['G. Mansfield'], month: 'January', year: '1995', status: 'EXPERIMENTAL', relations: [] });
  const wrong = await ask(q('G. Mansfield'));
  assert.equal(wrong.verdict, 'False');
  assert.match(wrong.answer, /^False\. RFC 1756 was written by T\. Rinne, not G\. Mansfield\. The title, date and status are right/);
  assert.equal(await verdict(q('T. Rinne')), 'True');
  assert.equal(await verdict(q('T. Rinne', 'March 1995')), 'False');
  assert.equal(await verdict(q('T. Rinne', 'January 1995', 'INFORMATIONAL')), 'False');
});

test('RFC claims in other wordings', async () => {
  assert.equal(await verdict('RFC 793 was written by Jon Postel and published in September 1981.'), 'True');
  assert.equal(await verdict('RFC 793 was obsoleted by RFC 9293.'), 'True');
  assert.equal(await verdict('RFC 793 was obsoleted by RFC 8446.'), 'False');
  assert.equal(await verdict('RFC 9110, HTTP Semantics, was edited by R. Fielding, M. Nottingham and J. Reschke.'), 'True');
  assert.equal(await verdict('RFC 9110 was published in June 2021.'), 'False');
  // on what the document says, or on two documents: not for the record to settle
  assert.equal(await verdict('RFC 793 requires a three-way handshake to open a connection, published in 1981.'), null);
  assert.equal(await verdict('RFC 793 and RFC 9110 were written by J. Postel.'), null);
  assert.ok(sameAuthor('Jon Postel', 'J. Postel') && !sameAuthor('G. Postel', 'J. Postel'));
});

test('a paper credited to someone names its author', () => {
  assert.equal(parseCitation('Is "Night storage of tram current in flywheels" (DOI 10.1000/tram.1) credited to G. Mansfield?').author, 'Mansfield');
});
