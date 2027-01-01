// "Look up ClinicalTrials.gov trials testing CAR-T therapies in multiple myeloma": the treatment and the
// condition are read apart and searched in their own fields, so the count is of trials that test the one in the other.
import { classQuery, drugsIn, members, oneEach } from './drugclass.js';
import { cached, clip, getJson } from '../http.js';
import { findCountries, findPhases, findStatus } from '../parse.js';

const TAIL = /\s+(?:therap(?:y|ies)|treatments?|drugs?|medicines?|interventions?|agents?|products?)$/i;
const tidy = (s) => s.replace(/["“”()]/g, ' ').replace(/^(?:the|any|new|novel|use of|effects? of|safety of|efficacy of)\s+/i, '').replace(/\s+/g, ' ').trim();

/** { treatment, condition, phases, status } when a question asks which trials test one in the other, or null. */
export function trialsAsked(question) {
  const q = String(question).replace(/\s+/g, ' ');
  if (/\bNCT\d{8}\b|\b(?:CTIS|EudraCT|ISRCTN)\b/i.test(q) || findCountries(q).length) return null;
  const named = /\bclinical\s?trials\.gov\b/i.test(q);
  const m = q.replace(/\s*\b(?:(?:on|in|from|at)\s+)?clinical\s?trials\.gov\b\s*(?:trials?\b(?=\s+(?:test|eval|invest|of|using|for))|:)?/i, (x) => (/trials?$/i.test(x.replace(/clinical\s?trials\.gov/i, '')) ? ' trials' : ' ; ')).match(/\b(?:trials?|studies)\b(?!\.gov)\s+(?:that\s+|which\s+)?(?:are\s+)?(?:(?:currently|actively)\s+)?(testing|test|evaluating|evaluate|investigating|investigate|assessing|assess|studying|study|examining|exploring|of|using|on|with|for)\s+(.+?)\s+(?:in|for|to treat|treating|against|as a? ?treatments? (?:for|of)|among)\s+(?:(?:patients|people|adults|children|participants|individuals)\s+(?:with|who have)\s+)?(.+?)(?=[.?;:,]|\s+(?:and\s+(?:list|give|report|state|summari[sz]e|include|provide|show|their|its)|with (?:their|status|phase|nct)|that|which|including|listing|showing|registered|on clinical)\b|$)/i);
  if (!m && named) return conditionAsked(q);
  if (!m || (!named && !/^(?:test|evaluat|investigat|assess|study|examin|explor)/i.test(m[1]))) return null;
  const treatment = tidy(m[2]).replace(TAIL, ''), condition = tidy(m[3]);
  const plain = (s) => s.length > 1 && s.split(' ').length <= 6 && !/^(?:\d+|recruit\w*|adults|children|patients|people|humans?|progress)$/i.test(s);
  return plain(treatment) && plain(condition) ? { treatment, condition, phases: findPhases(q), status: findStatus(q) } : null;
}

/** "Search ClinicalTrials.gov for interventional trials in idiopathic pulmonary fibrosis": a condition and no treatment. */
function conditionAsked(said) {
  const q = said.replace(/\s*\b(?:(?:listed|registered)\s+)?(?:(?:on|in|from|at)\s+)?clinical\s?trials\.gov\b/gi, ' ').replace(/\s+([.?;,])/g, '$1');
  const m = q.match(/\b(?:trials|studies)\s+(?:in|for|(?:of|in|for|with|enrolling|recruiting)\s+(?:patients|people|adults|children|participants)\s+with)\s+(?:(?:patients|people|adults|children|participants)\s+with\s+)?([^.,;?]+)/i);
  const condition = m ? tidy(m[1]) : '';
  if (condition.length < 3 || condition.split(' ').length > 6 || /^(?:\d+|adults|children|patients|people|humans?|progress|which|whom|it|this|that)\b/i.test(condition)) return null;
  if (/\b(?:and|with|that|which|whose|using|by|since|after|before|from|between|at)\b|\d{4}/i.test(condition)) return null;
  return { treatment: null, condition, phases: findPhases(q), status: findStatus(q), type: /\binterventional\b/i.test(q) ? 'interventional' : /\bobservational\b/i.test(q) ? 'observational' : null };
}

const said = (s) => String(s ?? 'unknown').toLowerCase().replace(/_/g, ' ');
const phaseOf = (ps) => { const n = (ps ?? []).map((p) => p.replace(/^PHASE/, '')).filter((p) => p !== 'NA'); return n[0] === 'EARLY_PHASE1' ? 'early phase 1' : n.length ? `phase ${n.join('/')}` : 'no phase stated'; };
const tally = (list) => { const m = new Map(); for (const x of list) m.set(x, (m.get(x) ?? 0) + 1); return [...m].sort((a, b) => b[1] - a[1]); };

async function search({ treatment, condition, phases, status, drugs = null, type = null }) {
  const p = new URLSearchParams({ 'query.cond': condition, 'query.intr': drugs ? classQuery(treatment, drugs) : treatment, countTotal: 'true', pageSize: '1000', fields: 'NCTId,BriefTitle,OverallStatus,Phase,LeadSponsorName,EnrollmentCount,InterventionName,StudyType,LastUpdatePostDate,HasResults' });
  if (!treatment) p.delete('query.intr');
  const limits = [phases.length ? `(${phases.map((x) => `AREA[Phase]PHASE${x}`).join(' OR ')})` : null, type ? `AREA[StudyType]${type.toUpperCase()}` : null].filter(Boolean);
  if (limits.length) p.set('filter.advanced', limits.join(' AND '));
  if (!treatment && status === 'ended') p.set('filter.overallStatus', 'COMPLETED');
  if (status === 'recruiting') p.set('filter.overallStatus', 'RECRUITING');
  return cached(`cta|${p}`, 60 * 60_000, async () => {
    const r = await getJson('ClinicalTrials.gov', `https://clinicaltrials.gov/api/v2/studies?${p}`, { timeoutMs: 12000 });
    if (!Array.isArray(r.studies)) throw new Error('ClinicalTrials.gov: no study list');
    return { total: r.totalCount ?? r.studies.length, trials: r.studies.map(({ protocolSection: s, hasResults }) => ({
      id: s.identificationModule.nctId, title: s.identificationModule.briefTitle ?? '', status: said(s.statusModule?.overallStatus), updated: s.statusModule?.lastUpdatePostDateStruct?.date ?? null,
      phase: phaseOf(s.designModule?.phases), type: said(s.designModule?.studyType), n: s.designModule?.enrollmentInfo?.count ?? null, sponsor: s.sponsorCollaboratorsModule?.leadSponsor?.name ?? null,
      given: (s.armsInterventionsModule?.interventions ?? []).map((x) => x.name).filter(Boolean), results: Boolean(hasResults),
    })) };
  });
}

/** The trials worth naming first: late phase, open or finished with results, large, and plainly on the condition. */
export function pick(trials, condition, max = 8) {
  const ws = condition.toLowerCase().split(' ');
  const v = (t) => (/3/.test(t.phase) ? 4 : /2/.test(t.phase) ? 2 : /1/.test(t.phase) ? 1 : 0) + (ws.every((w) => t.title.toLowerCase().includes(w)) ? 3 : 0) + (t.status === 'recruiting' ? 1 : 0) + (t.results ? 1 : 0)
    + Math.min(3, Math.log10(1 + (t.n ?? 0))) - (/withdrawn|terminated|unknown/.test(t.status) ? 3 : 0) - (t.type !== 'interventional' || /\blong[- ]term follow|\bexpanded access|\bregistry\b/i.test(t.title) ? 4 : 0);
  return [...trials].sort((a, b) => v(b) - v(a)).slice(0, max);
}

/** What a condition's trials test most often, placebo and the like left out. */
function tested(trials) {
  const names = trials.flatMap((t) => [...new Set(t.given.map((x) => x.toLowerCase().trim()))]).filter((x) => !/placebo|standard of care|usual care|sham|^(?:control|questionnaires?|blood (?:draw|sample)s?)$/.test(x));
  const most = tally(names).filter(([, n]) => n > 1).slice(0, 8);
  return most.length ? `Most often tested, by the name in the record: ${most.map(([k, n]) => `${k} (${n})`).join(', ')}.\n\n` : '';
}

export function sayTrials(asked, { total, trials }, today = new Date().toISOString().slice(0, 10)) {
  const limits = [asked.phases.length ? `phase ${asked.phases.join('/')}` : null, asked.status === 'recruiting' ? 'recruiting' : !asked.treatment && asked.status === 'ended' ? 'completed' : null].filter(Boolean).join(', ');
  const what = !asked.treatment ? `in "${asked.condition}"${limits ? ` (${limits})` : ''}` : `testing ${asked.drugs ? `${asked.treatment} (searched by class and by drug: ${asked.drugs.map((d) => d[0]).join(', ')})` : `"${asked.treatment}"`} in "${asked.condition}"${limits ? ` (${limits})` : ''}`;
  if (!total) return { text: `ClinicalTrials.gov lists no trial ${what} as of ${today}, searching the intervention and condition fields with the registry's own synonyms.`, top: [] };
  const top = asked.drugs ? oneEach(pick(trials, asked.condition, trials.length), asked.drugs).slice(0, 8) : pick(trials, asked.condition);
  const list = (xs) => tally(xs).map(([k, n]) => `${n} ${k}`).join(', ');
  const line = (t) => `${t.id} "${clip(t.title, 120)}" (${[t.phase, t.status, t.n != null ? `${t.n} participants` : null, t.given.length ? `tests ${clip(t.given.slice(0, 3).join(', '), 90)}` : null, t.sponsor, t.results ? 'results posted' : null].filter(Boolean).join('; ')})`;
  const partial = trials.length < total ? ` (counted over the first ${trials.length})` : '';
  return { top, text: `ClinicalTrials.gov lists ${total} ${asked.type ? `${asked.type} ` : ''}${total === 1 ? 'study' : 'studies'} ${what} as of ${today}.\n\nBy status${partial}: ${list(trials.map((t) => t.status))}.\nBy phase${partial}: ${list(trials.map((t) => t.phase))}.${asked.drugs ? `\nBy drug${partial}, a trial of two counting for both: ${list(trials.flatMap((t) => drugsIn(t, asked.drugs)))}.${asked.words != null ? ` Searching the words "${asked.treatment}" alone finds ${asked.words}, because most records name only the drug.` : ''}` : ''}\n\n${total > top.length ? 'Leading studies (' + (asked.drugs ? 'one for each drug first; ' : '') + 'latest phase, open or with results, largest first)' : 'The studies'}:\n${top.map((t, i) => `${i + 1}. ${line(t)}`).join('\n')}\n\n${asked.treatment ? '' : tested(trials)}How found: ${asked.treatment ? "the treatment was searched in the registry's intervention field and the disease in its condition field" : "the disease was searched in the registry's condition field"}, with the registry's own synonyms, so a few of the ${total} may treat several diseases, follow up earlier patients or only monitor ${asked.treatment ? 'the treatment' : 'the disease'}. Limits: these are sponsor-entered registry records, not results; "unknown" means the sponsor has not updated a study in time; trials registered only elsewhere are not counted.` };
}

/** The answer to such a request, or null when it is not one. */
export async function trialsTestingAnswer(question) {
  const asked = trialsAsked(question);
  if (!asked) return null;
  asked.drugs = asked.treatment ? members(asked.treatment) : null;
  // (the count by the class's own words is a cross-check: it is left out when it cannot be read)
  const [found, alone] = await Promise.all([search(asked), asked.drugs ? search({ ...asked, drugs: null }).catch(() => null) : null]);
  // a condition the register does not know is left to the other readers of the question
  if (!asked.treatment && !found.total) return null;
  if (alone) asked.words = alone.total;
  const { text, top } = sayTrials(asked, found);
  const u = new URLSearchParams({ cond: asked.condition, ...(asked.treatment ? { intr: asked.drugs ? classQuery(asked.treatment, asked.drugs) : asked.treatment } : {}) });
  const sources = [`https://clinicaltrials.gov/search?${u}`, ...top.map((t) => `https://clinicaltrials.gov/study/${t.id}`)];
  return { answer: text, brief: clip(`${found.total} CT.gov trials: ${asked.treatment ? `${asked.treatment} in ` : ''}${asked.condition}`, 80), source_count: sources.length, sources, parsed: asked, as_of: new Date().toISOString().slice(0, 10), ctis: null, isrctn: null, ctgov: { count: found.total, studies: top } };
}
