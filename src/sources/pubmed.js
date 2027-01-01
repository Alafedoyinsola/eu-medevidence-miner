// PubMed (NCBI E-utilities): find systematic reviews / meta-analyses (or, failing that, randomised
// trials) on a topic and read each one's conclusion.
import { powers } from './powers.js';
import { XMLParser } from 'fast-xml-parser';
import { cached, getJson, getText } from '../http.js';

const EU = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils';
const TOOL = 'tool=euromed-evidence';
const xml = new XMLParser({ htmlEntities: true, ignoreAttributes: false, attributeNamePrefix: '@', textNodeName: '#text', isArray: (n) => ['PubmedArticle', 'AbstractText'].includes(n) });

export const TIERS = [
  { kind: 'systematic review or meta-analysis', filter: '(systematic review[pt] OR meta-analysis[pt])' },
  { kind: 'randomised controlled trial', filter: 'randomized controlled trial[pt]' },
];
// for questions on associations: what follows people over time rather than assigning a treatment
export const COHORT_TIER = { kind: 'cohort or other observational study', filter: '(cohort studies[mh] OR cohort[tiab] OR case-control studies[mh] OR longitudinal[tiab]) NOT (review[pt] OR meta-analysis[pt])' };

// for a question that asks for one study's figures: secondary analyses and unlabelled trials too
export const STUDY_TIER = { kind: 'primary study', filter: 'hasabstract NOT (review[pt] OR systematic review[pt] OR meta-analysis[pt] OR comment[pt] OR editorial[pt] OR letter[pt])' };

// for a field too new for systematic reviews
export const EARLY_TIER = { kind: 'clinical trial', filter: 'clinical trial[pt] NOT randomized controlled trial[pt]' };
export const REVIEW_TIER = { kind: 'review', filter: 'hasabstract AND review[pt] NOT (systematic review[pt] OR meta-analysis[pt])' };

const text = (v) => {
  if (v == null) return '';
  if (typeof v === 'string' || typeof v === 'number') return String(v);
  if (Array.isArray(v)) return v.map(text).join(' ');
  return Object.entries(v).filter(([k]) => !k.startsWith('@')).map(([, x]) => text(x)).join(' ');
};

// a withdrawn paper is no evidence; one asked about by name is still found by articlesFor, and said to be retracted
const NOT_RETRACTED = 'NOT retracted publication[pt]';

/** PMIDs for `query` under a publication-type filter, most relevant first. */
async function search(query, filter, max) {
  const term = encodeURIComponent(`${query} AND ${filter} ${NOT_RETRACTED}`);
  const r = await getJson('PubMed', `${EU}/esearch.fcgi?db=pubmed&retmode=json&sort=relevance&retmax=${max}&${TOOL}&term=${term}`);
  return { ids: r.esearchresult?.idlist ?? [], count: Number(r.esearchresult?.count ?? 0) };
}

async function fetchArticles(ids) {
  if (!ids.length) return [];
  const body = await getText('PubMed', `${EU}/efetch.fcgi?db=pubmed&retmode=xml&${TOOL}&id=${ids.join(',')}`);
  // inline markup (AS01<sub>E</sub>, <i>P. falciparum</i>) kept in place as plain text
  const doc = xml.parse(powers(body).replace(/<\/?(?:sub|sup|i|b|u|em|strong|inf|scp)>/g, ''));
  return (doc?.PubmedArticleSet?.PubmedArticle ?? []).map((a) => {
    const cit = a.MedlineCitation ?? {};
    const art = cit.Article ?? {};
    const parts = (art.Abstract?.AbstractText ?? []).map((p) => ({ label: String(p?.['@Label'] ?? p?.['@NlmCategory'] ?? ''), text: text(p).replace(/\s+/g, ' ').trim() }));
    const concl = parts.filter((p) => /conclu|interpretation|implications/i.test(p.label)).map((p) => p.text).join(' ');
    const all = parts.map((p) => p.text).join(' ');
    // unlabelled abstracts: the last two sentences carry the conclusion
    const tail = all.split(/(?<=[.!?])\s+(?=[A-Z])/).slice(-2).join(' ');
    const pmid = text(cit.PMID).trim();
    const pd = art.Journal?.JournalIssue?.PubDate ?? {};
    return {
      pmid,
      title: text(art.ArticleTitle).replace(/\s+/g, ' ').trim(),
      year: String(pd.Year ?? text(pd.MedlineDate).slice(0, 4) ?? ''),
      conclusion: concl || tail,
      parts,
      types: [art.PublicationTypeList?.PublicationType ?? []].flat().map(text),
      journal: text(cit.MedlineJournalInfo?.MedlineTA ?? art.Journal?.Title),
      authors: [art.AuthorList?.Author ?? []].flat().map((x) => text(x.LastName ?? x.CollectiveName)).filter(Boolean),
      people: [art.AuthorList?.Author ?? []].flat().map((x) => (x.LastName ? [text(x.ForeName ?? x.Initials ?? ''), text(x.LastName)].filter(Boolean).join(' ') : text(x.CollectiveName))).filter(Boolean),
      doi: [art.ELocationID ?? []].flat().filter((x) => x?.['@EIdType'] === 'doi').map(text)[0]?.trim() ?? null,
      nct: [...new Set([...[art.DataBankList?.DataBank ?? []].flat().flatMap((b) => [b.AccessionNumberList?.AccessionNumber ?? []].flat().map(text)), ...(all.match(/\bNCT\d{8}\b/g) ?? [])].filter((x) => /^NCT\d{8}$/.test(x)))],
      abstract: all,
      url: `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`,
    };
  });
}

/** Articles matching a complete PubMed query, whatever their type. */
export async function articlesFor(query, max = 5) {
  return cached(`pmq|${max}|${query}`, 12 * 3600_000, async () => {
    const r = await getJson('PubMed', `${EU}/esearch.fcgi?db=pubmed&retmode=json&sort=relevance&retmax=${max}&${TOOL}&term=${encodeURIComponent(query)}`);
    return fetchArticles(r.esearchresult?.idlist ?? []);
  });
}

/** Clinical guidelines and standards of care on a condition from the past five years, the broad ones first. */
const NICHE = /\b(?:child\w*|pa?ediatric\w*|adolescen\w*|neonat\w*|pregnan\w*|gestational|peri-?operative|pulmonary|portal|portopulmonary|transplant\w*|echocardiogra\w*|critical|rhinitis|imaging|dental|surgery|screening)\b/gi;
export async function guidelinesFor(condition, question = '', max = 4, now = new Date().getFullYear()) {
  const c = condition.replace(/["()[\]]/g, ' ').trim();
  const found = await articlesFor(`"${c}"[ti:~2] AND (practice guideline[pt] OR guideline[pt] OR "standards of care"[ti] OR "consensus report"[ti] OR "guidelines"[ti]) AND ${now - 5}:3000[dp] AND hasabstract`, 20);
  const asked = `${condition} ${question}`.toLowerCase();
  // a special case the question did not name (children, pregnancy, surgery) comes last
  const value = (a) => (a.types.some((t) => /guideline/i.test(t)) ? 1 : 0) - (a.title.match(NICHE) ?? []).filter((w) => !asked.includes(w.toLowerCase())).length * 3;
  return found.filter((a) => a.abstract.length > 200 && !/\b(?:adherence|protocol|survey|comparison of|quality of)\b/i.test(a.title))
    .map((a, i) => ({ a, v: value(a) - i / 20 })).sort((x, y) => y.v - x.v).map((x) => x.a).slice(0, max);
}

/** Reviews of everything a food, habit or substance does to health, those pooling many meta-analyses first. */
const ANIMAL = /\b(?:mice|mouse|rats?|murine|animal|in vitro|in vivo|livestock|poultry|chemical composition|molecular mechanisms?)\b/i;
// one patient group, or one outcome few people ask about
const NARROW = /\b(?:(?:in|among|for) (?:\w+ )?(?:patients|people|persons|men|women|children|athletes|survivors) (?:with|and)?|patients|survivors|-related lymphedema|replacing|replacement|extracts?|ozone|performance|biomarker)\b/i;
export async function healthReviewsFor(subject, max = 4, now = new Date().getFullYear()) {
  const c = subject.replace(/["()[\]]/g, ' ').trim();
  const tail = ' AND hasabstract NOT (comment[pt] OR letter[pt] OR editorial[pt] OR retracted publication[pt])';
  const kind = c.split(/\s+/).at(-1);
  const [wide, pooled] = await Promise.all([
    // an overview may be titled by the wider word: "Tea consumption and health outcomes" treats green tea
    articlesFor(`(("${c}"[ti] AND ("umbrella review"[ti] OR "health outcomes"[ti] OR "health benefits"[ti] OR "health effects"[ti] OR "human health"[ti] OR (overview[ti] AND "meta-analyses"[ti]))) OR ("${kind}"[ti] AND "umbrella review"[ti] AND "${c}"[tiab]))${tail}`, 20),
    articlesFor(`"${c}"[ti] AND meta-analysis[pt] AND (mortality[ti] OR cardiovascular[ti] OR "heart disease"[ti] OR stroke[ti] OR cancer[ti] OR diabetes[ti] OR "blood pressure"[ti] OR cholesterol[ti] OR lipid*[ti])${tail}`, 15).catch(() => []),
  ]);
  const found = [...wide, ...pooled.filter((a) => !wide.some((b) => b.pmid === a.pmid))];
  const value = (a) => (/\bumbrella\b|\boverview of\b/i.test(a.title) ? 4 : 0) + (/\bmeta-analys[ei]s\b/i.test(`${a.title} ${a.types.join(' ')}`) ? 2 : 0) + (/\b(?:multiple )?health outcomes\b|\band (?:human )?health\b/i.test(a.title) ? 2 : 0)
    + (/\bmortality\b/i.test(a.title) ? 1 : 0) + (a.types.some((t) => /review/i.test(t)) ? 1 : 0) - (a.types.some((t) => /trial/i.test(t)) ? 3 : 0) - (ANIMAL.test(a.title) ? 4 : 0) - (NARROW.test(a.title) ? 4 : 0) - Math.min(3, (now - Number(a.year || 0)) / 7);
  return found.filter((a) => a.abstract.length > 200 && !/\bprotocol\b/i.test(a.title)).map((a, i) => ({ a, v: value(a) - i / 20 })).sort((x, y) => y.v - x.v).map((x) => x.a).slice(0, max);
}

/** Articles of one evidence tier (see TIERS) for `query`, and how many PubMed holds in total. */
export async function findArticles(query, tier, max = 8) {
  return cached(`pm|${tier.filter}|${query}`, 12 * 3600_000, async () => {
    const { ids, count } = await search(query, tier.filter, max);
    return { kind: tier.kind, count, articles: await fetchArticles(ids), query: `${query} AND ${tier.filter}` };
  });
}
