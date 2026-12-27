// "Will Sanofi's venglustat trial show efficacy?": a trial's result cannot be known before it is read out,
// so the answer gives what bears on it: the sponsor's own trials of that drug on ClinicalTrials.gov, which
// have posted results (with the primary outcome's figures), when the others report, and published trials.
import { cached, clip, getJson } from '../http.js';
import { articlesFor } from '../sources/pubmed.js';

const ASK = /^\s*(?:will|did|does|has|have|is|can|could)\s+(?:the\s+)?(.{2,60}?)['’]s?\s+(.{2,90}?)\s+(?:be\s+|been\s+|likely\s+(?:to\s+)?|going\s+to\s+|expected\s+to\s+)*(show|shown|demonstrate|meet|met|succeed|successful|fail|work|prove|reach|hit|achieve|deliver|report|improve|reduce|beat|effective|efficacious)\b/i;
const KIND = /\b(?:new|novel|experimental|investigational|candidate|(?:late|mid|early)[- ]stage|phase\s+(?:[1-4]|i{1,3}v?|iv)(?:[ab])?|clinical|trials?|stud(?:y|ies)|drugs?|treatment|therapy|programme?|medicine)\b/gi;
const HEALTHY = /\b(?:trials?|stud(?:y|ies)|drugs?|vaccines?|therap(?:y|ies)|treatments?|medicines?|efficacy|endpoints?|phase\s+[1-4i])\b/i;

/** { sponsor, subject } of a question on how a company's trial will turn out, else null. */
export function outcomeQuestion(question) {
  const q = String(question).replace(/\s+/g, ' ').trim();
  const m = q.match(ASK);
  if (!m || !HEALTHY.test(q)) return null;
  const subject = m[2].replace(KIND, ' ').replace(/\s+/g, ' ').replace(/^[\s,-]+|[\s,-]+$/g, '');
  const sponsor = m[1].trim();
  return subject.length > 1 && /^[A-Z0-9]/.test(sponsor) ? { sponsor, subject } : null;
}

const phaseNo = (p) => Math.max(0, ...p.phases);
const phaseText = (p) => (p.phases.length ? `phase ${p.phases.join('/')}` : 'phase not stated');

async function sponsorTrials({ sponsor, subject }) {
  const fields = 'NCTId,BriefTitle,Acronym,OverallStatus,WhyStopped,Phase,LeadSponsorName,PrimaryCompletionDate,EnrollmentCount,PrimaryOutcomeMeasure,HasResults,InterventionName,InterventionOtherName';
  // "COVID-flu vaccine" is registered as COVID and influenza: a compound is also tried as its words
  const terms = [...new Set([subject, subject.replace(/(\p{Ll}|\b[A-Z]+)-(?=\p{Ll})/gu, '$1 ').replace(/\bflu\b/gi, 'influenza')])];
  for (const term of terms) {
    const q = new URLSearchParams({ 'query.term': term, 'query.spons': sponsor, countTotal: 'true', pageSize: '50', sort: 'LastUpdatePostDate:desc', fields });
    const r = await cached(`cto|${q}`, 3 * 3600_000, () => getJson('ClinicalTrials.gov', `https://clinicaltrials.gov/api/v2/studies?${q}`, { timeoutMs: 10000 }));
    const all = (r.studies ?? []).map((s) => {
      const p = s.protocolSection;
      return {
        id: p.identificationModule.nctId, title: p.identificationModule.briefTitle ?? '', acronym: p.identificationModule.acronym ?? null,
        status: String(p.statusModule?.overallStatus ?? 'unknown').toLowerCase().replace(/_/g, ' '), why: p.statusModule?.whyStopped ?? null,
        completes: p.statusModule?.primaryCompletionDateStruct?.date ?? null, sponsor: p.sponsorCollaboratorsModule?.leadSponsor?.name ?? '',
        phases: (p.designModule?.phases ?? []).map((x) => Number(x.match(/PHASE(\d)/)?.[1])).filter(Boolean), n: p.designModule?.enrollmentInfo?.count ?? null,
        outcome: p.outcomesModule?.primaryOutcomes?.[0]?.measure ?? null, results: Boolean(s.hasResults),
        drugs: (p.armsInterventionsModule?.interventions ?? []).flatMap((x) => [x.name, ...(x.otherNames ?? [])]).join(' '), url: `https://clinicaltrials.gov/study/${p.identificationModule.nctId}`,
      };
    });
    if (!all.length) continue;
    // trials that name the subject itself lead over those that only mention it somewhere
    const ws = term.toLowerCase().split(/\s+/);
    const named = all.filter((t) => ws.every((w) => `${t.title} ${t.acronym ?? ''} ${t.drugs}`.toLowerCase().includes(w)));
    return { term, total: named.length || (r.totalCount ?? all.length), trials: named.length ? named : all };
  }
  return null;
}

/** The primary outcome's posted statistics: "P = 0.01 (ANCOVA; LS mean difference -2.1, 95% CI -3 to -1)". */
export function postedResult(record) {
  const m = (record?.resultsSection?.outcomeMeasuresModule?.outcomeMeasures ?? []).filter((x) => x.type === 'PRIMARY');
  if (!m.length) return null;
  const said = m.slice(0, 2).map((x) => {
    const a = (x.analyses ?? []).find((y) => y.pValue);
    if (!a) return `"${clip(x.title, 130)}" (no P value posted)`;
    const p = /^[<>=]/.test(a.pValue) ? a.pValue.replace(/^([<>=]+)\s*/, '$1 ') : `= ${a.pValue}`;
    const effect = a.paramValue ? `; ${a.paramType ?? 'estimate'} ${a.paramValue}${a.ciLowerLimit && a.ciUpperLimit ? `, ${a.ciPctValue ?? 95}% CI ${a.ciLowerLimit} to ${a.ciUpperLimit}` : ''}` : '';
    return `"${clip(x.title, 130)}": P ${p}${effect}`;
  });
  return `${m.length} primary outcome${m.length > 1 ? 's' : ''}: ${said.join('; ')}`;
}

const line = (t) => `${t.id}${t.acronym ? ` (${t.acronym})` : ''}, ${phaseText(t)}, ${t.status}${t.why ? ` ("${clip(t.why, 120)}")` : ''}, ${t.n ?? '?'} participants: "${clip(t.title, 120)}"`;

/** The answer for such a question, or null when it is not one or the sponsor has no such trial. */
export async function outcomeAnswer(question) {
  const ask = outcomeQuestion(question);
  if (!ask) return null;
  const ws = ask.subject.split(/\s+/);
  const [found, arts] = await Promise.all([
    sponsorTrials(ask),
    articlesFor(`${ws.map((w) => `${w}[ti]`).join(' AND ')} AND (clinical trial[pt] OR randomized controlled trial[pt]) NOT retracted publication[pt]`, 3).catch(() => null),
  ]);
  if (!found) return null;
  const today = new Date().toISOString().slice(0, 10);
  const lead = (t) => t.sponsor.toLowerCase().includes(ask.sponsor.toLowerCase());
  const order = [...found.trials].sort((a, b) => Number(lead(b)) - Number(lead(a)) || phaseNo(b) - phaseNo(a) || String(a.completes ?? '9').localeCompare(String(b.completes ?? '9')));
  // the newest results say most about the drug now
  const done = order.filter((t) => t.results).sort((a, b) => Number(lead(b)) - Number(lead(a)) || phaseNo(b) - phaseNo(a) || String(b.completes ?? '').localeCompare(String(a.completes ?? ''))).slice(0, 3);
  const stopped = order.filter((t) => !t.results && /terminated|withdrawn|suspended/.test(t.status)).slice(0, 2);
  const open = order.filter((t) => !t.results && !/terminated|withdrawn|suspended/.test(t.status)).slice(0, 4);
  const posted = await Promise.all(done.map((t) => cached(`ctr|${t.id}`, 6 * 3600_000, () => getJson('ClinicalTrials.gov', `https://clinicaltrials.gov/api/v2/studies/${t.id}?fields=resultsSection.outcomeMeasuresModule`, { timeoutMs: 10000 })).then(postedResult, () => null)));
  // a disease ("Debiopharm's AML drug") is no drug name: papers on it would be about other companies' drugs
  const isDrug = found.trials.some((t) => ws.every((w) => `${t.drugs} ${t.acronym ?? ''}`.toLowerCase().includes(w.toLowerCase())));
  const papers = (isDrug ? arts ?? [] : []).filter((a) => ws.every((w) => a.title.toLowerCase().includes(w.toLowerCase()))).slice(0, 2);
  const name = `${ask.sponsor}'s ${ask.subject}`;
  const parts = [done.length
    ? `Partly known: ${name} has trials with posted results, and others that have not reported, whose outcome cannot be known in advance.`
    : `Not known yet: none of the ${ask.subject} trials with ${ask.sponsor} on ClinicalTrials.gov has posted results as of ${today}, so whether efficacy will be shown cannot be stated, only what is being tested and when it reports.`];
  parts.push(`ClinicalTrials.gov lists ${found.total} trial${found.total === 1 ? '' : 's'} of ${found.term} with ${ask.sponsor} as sponsor or collaborator.`);
  if (done.length) parts.push(`Results posted: ${done.map((t, k) => `${line(t)}${posted[k] ? `. ${posted[k]}` : ''}`).join(' | ')}. These figures are the sponsor's own registry entries.`);
  if (open.length) parts.push(`No results posted: ${open.map((t) => `${line(t)}${t.outcome ? `; primary outcome "${clip(t.outcome, 130)}"` : ''}; primary completion ${t.completes ?? 'not stated'}`).join(' | ')}.`);
  if (stopped.length) parts.push(`Stopped: ${stopped.map(line).join(' | ')}.`);
  if (papers.length) parts.push(`Published trials: ${papers.map((a) => `PMID ${a.pmid} (${a.year}) "${clip(a.title, 130)}": ${clip(a.conclusion || a.abstract, 320)}`).join(' | ')}.`);
  else if (!arts) parts.push('PubMed could not be read just now, so published trials are not covered.');
  else if (isDrug) parts.push(`No published clinical trial with ${ask.subject} in its title was found in PubMed.`);
  parts.push('Company press releases and conference reports are not covered.');
  const sources = [...[...done, ...open, ...stopped].map((t) => t.url), ...papers.map((a) => a.url)];
  return { answer: parts.join(' '), brief: clip(`${name}: ${found.total} trials, ${done.length ? `${done.length} with results` : 'no results yet'}`, 80), source_count: sources.length, sources, as_of: today };
}
