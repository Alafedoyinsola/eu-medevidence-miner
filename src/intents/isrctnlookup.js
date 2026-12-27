// Research questions about trials named by ISRCTN number ("Where should I look up ISRCTN40970912: the
// EU CTIS or a UK registry? Report the trial's title, sponsor and when it recruits."), answered from
// each trial's ISRCTN record. When the register cannot be read, the part that needs no record (which
// register holds the number) is still answered, and what was not read is said.
import { clip } from '../http.js';
import { isrctnByNumber } from '../sources/isrctn.js';

export const ISRCTN_QUESTION = /\bISRCTN\s?\d{6,8}\b/i;
const page = (id) => `https://www.isrctn.com/${id}`;
const WHERE = 'ISRCTN is a UK-based trial registry (isrctn.com), and an ISRCTN number is looked up there, not in the EU\'s CTIS, which files trials under EU CT numbers such as 2024-515539-31-00.';
const asksWhere = (q) => /\b(?:where|which|what)\b.*\b(?:look|regist\w*|find|search|database)|\bCTIS\b|\bEudraCT\b/i.test(q);

function sentence(t, q) {
  const fields = [
    [/\bsponsor|\bfund/i, `sponsor ${t.sponsor ?? 'not stated'}`],
    [/\brecruit|\bdates?\b|\bwhen\b|\bstart|\bend/i, `recruitment from ${t.recruitment_start ?? 'a date not stated'} to ${t.recruitment_end ?? 'a date not stated'} (${t.status.toLowerCase()})`],
    [/\bphase/i, t.phase ? `phase: ${t.phase}` : 'phase not stated'],
    [/\bcondition|\bdisease/i, t.condition ? `condition: ${clip(t.condition, 160)}` : null],
    [/\bcountr|\bwhere\b|\bsites?\b/i, t.countries.length ? `recruiting countries: ${t.countries.join(', ')}` : null],
    [/\benrol|\bparticipants?\b|\bsample/i, t.enrolment ? `${t.enrolment} participants` : null],
    [/\bintervention|\bdrugs?\b/i, t.interventions ? `interventions: ${clip(t.interventions, 160)}` : null],
    [/\bEudraCT|\bCTIS|\bNCT|\bother (?:numbers|identifiers)/i, [t.eudract && `EudraCT ${t.eudract}`, t.nct && `ClinicalTrials.gov ${t.nct}`].filter(Boolean).join(', ') || null],
  ].filter(([, text]) => text);
  const order = [...fields.filter(([re]) => re.test(q)), ...fields.filter(([re]) => !re.test(q))];
  return `${t.id} is titled "${clip(t.title ?? 'untitled', 300)}": ${order.map(([, text]) => text).join('; ')}.`;
}

/** The research answer for the ISRCTN numbers a question names. */
export async function isrctnAnswer(question) {
  const ids = [...new Set((question.match(/\bISRCTN\s?\d{6,8}\b/gi) ?? []).map((x) => x.toUpperCase().replace(/\s/g, '')))].slice(0, 5);
  if (!ids.length) return null;
  const today = new Date().toISOString().slice(0, 10);
  const read = await Promise.all(ids.map((id) => isrctnByNumber(id).then((t) => ({ id, t }), (err) => ({ id, err }))));
  const trials = read.map((r) => r.t).filter(Boolean);
  const absent = read.filter((r) => !r.t && !r.err).map((r) => r.id);
  const unread = read.filter((r) => r.err);
  const parts = [
    asksWhere(question) || unread.length ? WHERE : null,
    ...trials.map((t) => sentence(t, question)),
    absent.length ? `${absent.join(', ')}: ISRCTN has no record under ${absent.length > 1 ? 'these numbers' : 'this number'}; check the digits.` : null,
    unread.length ? `The record${unread.length > 1 ? 's' : ''} for ${unread.map((r) => r.id).join(', ')} could not be read: the ISRCTN site is not responding at the moment (${unread[0].err.message}). So the title, sponsor and recruitment dates are not given here rather than guessed. They are on ${unread.map((r) => page(r.id)).join(' , ')} once the site is back; the WHO search portal (trialsearch.who.int) also carries copies of ISRCTN records.` : null,
    trials.length ? `Source: ISRCTN registry, as of ${today}.` : null,
  ].filter(Boolean);
  const t0 = trials[0];
  return {
    answer: parts.join(' '), brief: clip(t0 ? `${t0.id}: ${t0.status}, ${t0.sponsor ?? 'sponsor not stated'}` : `${ids[0]}: ${unread.length ? 'ISRCTN, not readable now' : 'not on ISRCTN'}`, 80),
    source_count: ids.length, sources: ids.map(page), as_of: today, ctis: null, isrctn: { count: trials.length, trials },
    partial: unread.length ? `Not read: ISRCTN (${unread.map((r) => r.id).join(', ')})` : undefined,
  };
}
