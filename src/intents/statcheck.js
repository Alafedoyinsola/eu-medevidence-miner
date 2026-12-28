// Claims that a national figure rose or fell between two years ("Zambia, 2004 to 2010: the renewable
// share of final energy consumption rose"), or was a stated value in one year, checked against the
// World Bank's yearly series.
import { clip } from '../http.js';
import { wbCountries, wbReleases, wbSeries } from '../sources/worldbank.js';

// what a claim calls the figure -> the World Bank indicator; the first match wins, so narrower wordings come first
const INDICATORS = [
  [/renewable\b.*\b(?:electricity|power)\b|\b(?:electricity|power)\b.*\brenewable/i, 'EG.ELC.RNEW.ZS'],
  [/renewable\b.*\benergy|\benergy\b.*\brenewable/i, 'EG.FEC.RNEW.ZS'],
  [/access to (?:clean|modern)(?: cooking)? fuels?|clean cooking/i, 'EG.CFT.ACCS.ZS'],
  [/access to electricity|electricity access|electrification rate/i, 'EG.ELC.ACCS.ZS'],
  [/life expectancy/i, 'SP.DYN.LE00.IN', /\b(?:women|men|female|male|healthy)\b/i],
  [/maternal mortality/i, 'SH.STA.MMRT'],
  [/infant mortality/i, 'SP.DYN.IMRT.IN'],
  [/(?:under[- ]?(?:5|five)|child) mortality/i, 'SH.DYN.MORT'],
  [/(?:adolescent|teen\w*) (?:fertility|birth)/i, 'SP.ADO.TFRT'],
  [/\b(?:CO2|CO₂|carbon dioxide|carbon) emissions?\b.*\bper (?:capita|person|head)|\bper[- ](?:capita|person)\b.*\b(?:CO2|CO₂|carbon dioxide|carbon) emissions?/i, 'EN.GHG.CO2.PC.CE.AR5'],
  [/crude birth rate|birth rate/i, 'SP.DYN.CBRT.IN', /adolescent|teen/i],
  [/crude death rate/i, 'SP.DYN.CDRT.IN'],
  [/suicide (?:mortality )?rate/i, 'SH.STA.SUIC.P5', /\b(?:women|men|female|male|age-standardi[sz]ed)\b/i],
  [/HIV prevalence|prevalence of HIV/i, 'SH.DYN.AIDS.ZS', /\b(?:women|men|female|male|young|youth)\b/i],
  [/diabetes prevalence|prevalence of diabetes/i, 'SH.STA.DIAB.ZS'],
  [/prevalence of stunting|stunting (?:rate|prevalence)/i, 'SH.STA.STNT.ZS'],
  [/(?:tobacco|smoking) (?:use|prevalence|rate)|prevalence of (?:current )?(?:tobacco|smoking)/i, 'SH.PRV.SMOK', /\b(?:women|men|female|male)\b/i],
  [/alcohol consumption per/i, 'SH.ALC.PCAP.LI', /\b(?:women|men|female|male)\b/i],
  [/(?:DPT|DTP3?) (?:immuni[sz]ation|vaccination|coverage)/i, 'SH.IMM.IDPT'],
  [/births attended by skilled/i, 'SH.STA.BRTC.ZS'],
  [/basic drinking water/i, 'SH.H2O.BASW.ZS'],
  [/literacy rate/i, 'SE.ADT.LITR.ZS', /\b(?:women|men|female|male|youth)\b/i],
  [/(?:aged? )?65 (?:and|or) (?:above|over|older)|65\+/i, 'SP.POP.65UP.TO.ZS'],
  [/fertility rate|births per woman/i, 'SP.DYN.TFRT.IN', /adolescent|teen/i],
  [/youth unemployment/i, 'SL.UEM.1524.ZS'],
  [/unemployment/i, 'SL.UEM.TOTL.ZS', /\b(?:women|men|female|male|long-term)\b/i],
  [/labou?r force participation/i, 'SL.TLF.CACT.ZS', /\b(?:women|men|female|male)\b/i],
  [/(?:internet us|us\w+ the internet|online population)/i, 'IT.NET.USER.ZS'],
  [/mobile (?:cellular|phone) subscriptions? per/i, 'IT.CEL.SETS.P2'],
  [/undernourish/i, 'SN.ITK.DEFC.ZS'],
  [/forest (?:area|cover)|forested/i, 'AG.LND.FRST.ZS'],
  [/agricultural land/i, 'AG.LND.AGRI.ZS'],
  [/gini|income inequality/i, 'SI.POV.GINI'],
  [/women\b.*\bparliament|parliament\w*\b.*\bwomen/i, 'SG.GEN.PARL.ZS'],
  [/military (?:expenditure|spending)\b.*\bGDP/i, 'MS.MIL.XPND.GD.ZS'],
  [/health (?:expenditure|spending)\b.*\bGDP/i, 'SH.XPD.CHEX.GD.ZS'],
  [/(?:research and development|R&D)\b.*\bGDP/i, 'GB.XPD.RSDV.GD.ZS'],
  [/remittances?\b.*\bGDP/i, 'BX.TRF.PWKR.DT.GD.ZS'],
  [/foreign direct investment\b.*\bGDP/i, 'BX.KLT.DINV.WD.GD.ZS'],
  [/exports?\b.*\bGDP/i, 'NE.EXP.GNFS.ZS'],
  [/imports?\b.*\bGDP/i, 'NE.IMP.GNFS.ZS'],
  [/inflation/i, 'FP.CPI.TOTL.ZG'],
  [/urban (?:population )?share|share\b.*\burban|urbani[sz]ation/i, 'SP.URB.TOTL.IN.ZS'],
  [/GDP growth/i, 'NY.GDP.MKTP.KD.ZG'],
  [/real GDP per (?:capita|person)/i, 'NY.GDP.PCAP.KD'],
  [/GDP per (?:capita|person)/i, 'NY.GDP.PCAP.CD'],
  [/population growth/i, 'SP.POP.GROW'],
  [/(?:total )?population\b(?!.*(?:%|per ?cent|share|proportion|living|with|using))/i, 'SP.POP.TOTL'],
];

const UP = /\b(?:rose|risen|rises?|rising|increas\w+|grew|grown|climb\w*|went up|gained|higher)\b/i;
const DOWN = /\b(?:fell|fallen|falls?|falling|decreas\w+|declin\w+|dropp\w+|shr[aiu]nk\w*|went down|lower)\b/i;

/** { indicator, from, to, up } read from a claim, or null. `up` is null when it states more than a direction. */
export function statClaim(claim) {
  const years = [...new Set((claim.match(/\b(?:19[6-9]\d|20[0-4]\d)\b/g) ?? []))].map(Number).sort((a, b) => a - b);
  if (years.length !== 2) return null;
  const hit = INDICATORS.find(([re]) => re.test(claim));
  if (!hit || hit[2]?.test(claim)) return null;
  const up = UP.test(claim); const down = DOWN.test(claim);
  if (!up && !down) return null;
  // a size ("rose by 12%", "doubled"), a negation or both directions: more than a direction is claimed
  const rest = claim.replace(/\b(?:19[6-9]\d|20[0-4]\d)\b/g, ' ').replace(/under[- ]?5/gi, ' ');
  const plain = up !== down && !/\d|\b(?:not|never|no|did ?n.t|doubl\w+|tripl\w+|halv\w+|steadily|every year|sharply|slightly|faster|than)\b/i.test(rest);
  return { indicator: hit[1], from: years[0], to: years[1], up: plain ? up : null };
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
async function countriesIn(claim) {
  let t = ` ${claim.toLowerCase()} `;
  const names = (await wbCountries()).flatMap((c) => c.names.map((n) => ({ n, c }))).sort((a, b) => b.n.length - a.n.length);
  const found = new Map();
  for (const { n, c } of names) {
    const re = new RegExp(`(?<![\\p{L}-])${esc(n)}(?![\\p{L}-])`, 'gu');
    if (re.test(t)) { found.set(c.id, c); t = t.replace(re, ' '); }
  }
  return [...found.values()];
}

const show = (v) => (Math.abs(v) >= 1000 ? Math.round(v).toLocaleString('en-US') : String(Number(v.toFixed(2))));

const MONTHS = /\b(?:january|february|march|april|june|july|august|september|october|november|december|month\w*|quarter\w*|Q[1-4]|weekly|daily)\b/i;
const MORE = /\b(?:more than|over|above|exceed\w*|higher than|greater than)\b/i;
const LESS = /\b(?:less than|under|below|lower than|fewer than)\b/i;
const FLOOR = /\b(?:at least|no less than|not less than|no fewer than|a minimum of)\b/i;
const CEILING = /\b(?:at most|no more than|not more than|up to|a maximum of)\b/i;
const NAMED = /\bworld bank|\bmodell?ed\b|\bILO\b|\bWDI\b/i;

/** { indicator, year, value, step, op, about, named } from a claim that gives one figure for one year, or null. */
export function valueClaim(claim) {
  const text = claim.replace(/\b\d{4}-\d{2}-\d{2}\b/g, ' ');
  const years = [...new Set(text.match(/\b(?:19[6-9]\d|20[0-4]\d)\b/g) ?? [])];
  if (years.length !== 1) return null;
  const hit = INDICATORS.find(([re]) => re.test(text));
  if (!hit || hit[2]?.test(text) || MONTHS.test(text) || /\b(?:PPP|core|food|forecast\w*|project\w*|expected)\b/i.test(text)) return null;
  // what is counted, not the figure: "per 1,000 live births", "under-5", "ages 15-24"
  let rest = text.replace(COUNTED, ' ').replace(/\b(?:19[6-9]\d|20[0-4]\d)\b/g, ' ')
    .replace(/\bper [\d,]+/gi, ' ').replace(/\bunder[- ]?(?:5|five)s?\b/gi, ' ')
    .replace(/\b(?:aged?|ages)\s+\d+\s*(?:[-–]|to)\s*\d+|\b15\+|\b15[-–]24\b/gi, ' ');
  // "at least" and "at most" take in the figure itself; read first, as "no more than" holds "more than"
  const floor = FLOOR.test(rest); const ceiling = CEILING.test(rest);
  if (floor || ceiling) rest = rest.replace(new RegExp(FLOOR.source, 'gi'), ' ').replace(new RegExp(CEILING.source, 'gi'), ' ');
  const more = MORE.test(rest); const less = LESS.test(rest);
  rest = rest.replace(new RegExp(MORE.source, 'gi'), ' ').replace(new RegExp(LESS.source, 'gi'), ' ');
  // a change, a peak, a negation or a comparison is another claim than "it was X"
  if (floor + ceiling + more + less > 1 || UP.test(rest) || DOWN.test(rest)) return null;
  if (/\b(?:not|never|no|isn.t|wasn.t|reached|peak\w*|hit|record|highest|lowest|average\w*|between|doubl\w+|than|nearest|at least|at most|up to)\b/i.test(rest)) return null;
  const nums = [...rest.matchAll(/(?<![\w.,])([-−]?)(\d[\d,]*(?:\.\d+)?)\s*(thousand|million|billion|bn|m)?\b/gi)];
  if (nums.length !== 1) return null;
  const [, sign, digits, unit] = nums[0];
  const size = { thousand: 1e3, million: 1e6, m: 1e6, billion: 1e9, bn: 1e9 }[unit?.toLowerCase()] ?? 1;
  const percent = /\.(?:ZS|ZG)$/.test(hit[1]);
  if (percent ? size !== 1 : /%|per ?cent/i.test(rest)) return null;
  const plain = digits.replace(/,/g, '');
  const value = Number(plain) * size * (sign ? -1 : 1);
  // the last digit written: 2.87 -> 0.01, "28 million" -> a million, 15,000 -> 1,000
  const step = plain.includes('.') ? 10 ** -plain.split('.')[1].length : 10 ** (/,/.test(digits) ? plain.match(/0*$/)[0].length : 0);
  return { indicator: hit[1], year: Number(years[0]), value, step: step * size, digits: plain.split('.')[1]?.length ?? 0, op: more ? '>' : less ? '<' : floor ? '>=' : ceiling ? '<=' : '=', about: /\b(?:about|around|approximately|roughly|nearly|almost|some|circa|close to)\b|~/i.test(rest), named: NAMED.test(text) };
}

// a part of the country, or a place inside it: the national figure does not answer the claim
const PART = /\b(?:rural|city|province|provincial|region\w*|district|county|capital|northern|southern|eastern|western)\b/i;
const COMMON = /^(?:co|hiv|dpt|dtp|adolescent|teenage|suicide|prevalence|diabetes|tobacco|smoking|alcohol|literacy|crude|carbon|dioxide|emissions?|stunting|above|below|over|under|more|less|fewer|higher|lower|greater|exceeding|exactly|precisely|about|around|roughly|nearly|almost|approximately|some|just|only|that|this|there|here|with|when|if|we|i|he|she|they|you|my|our|one|at|least|most|no|than|not|statement|brochure|article|leaflet|textbook|newspaper|website|blog|post|quote|source|sources|figure|value|number|level|live|deaths?|women|years?|statistics?|according|the|in|a|an|at|by|as|for|from|of|is|was|were|did|does|it|its|and|according|claim|fact|verify|check|true|false|student|report|data|world|bank|bank.s|ilo|wdi|un|gdp|us|usd|r&d|total|national|modell?ed|estimates?|estimated|rate|share|annual|year|people|percent|gini|index|development|indicators?|real|per|capita|life|expectancy|births?|mortality|infant|maternal|child|fertility|youth|unemployment|labou?r|force|participation|renewable|energy|electricity|access|internet|users?|population|growth|inflation|forest|area|land|agricultural|urban|consumer|prices?|exports?|imports?|remittances|foreign|direct|investment|health|military|expenditure|spending)$/i;

// births, deaths, health, energy and land: one UN or IEA estimate that every publisher repeats, so a near miss is a miss
const SHARED = /^(?:SP\.DYN|SH\.(?!XPD)|EG\.|AG\.)/;

async function valueCheck(claim) {
  const s = valueClaim(claim);
  if (!s) return null;
  const places = await countriesIn(claim);
  if (places.length !== 1) return null;
  const [place] = places;
  const left = claim.toLowerCase();
  const kept = new Set();
  for (const n of place.names) if (left.includes(n)) for (const w of n.split(/[\s,]+/)) kept.add(w);
  const strange = (claim.match(/\b\p{Lu}[\p{L}&'’]*/gu) ?? []).map((w) => w.replace(/['’]s$/, '')).filter((w) => !COMMON.test(w) && !kept.has(w.toLowerCase()));
  if (strange.length || PART.test(left.replace(place.names.find((n) => left.includes(n)) ?? '', ' '))) return null;
  // unemployment has two series: the ILO's modelled one and the country's own
  const national = s.indicator === 'SL.UEM.TOTL.ZS' ? 'SL.UEM.TOTL.NE.ZS' : null;
  const ids = !national ? [s.indicator] : /national estimate/i.test(claim) ? [national] : /modell?ed|\bILO\b/i.test(claim) ? [s.indicator] : [s.indicator, national];
  const read = (await Promise.all(ids.map(async (id) => ({ id, ...(await wbSeries(place.id, id, s.year, s.year)) })))).map((r) => ({ ...r, v: r.values[s.year] })).filter((r) => r.v != null);
  if (!read.length) return null;
  const gap = (r) => Math.abs(r.v - s.value) / Math.max(Math.abs(r.v), 1e-9);
  const exact = (r) => (s.op === '>' ? r.v > s.value : s.op === '<' ? r.v < s.value : s.op === '>=' ? r.v >= s.value - s.step / 2 : s.op === '<=' ? r.v <= s.value + s.step / 2 : Math.abs(r.v - s.value) <= s.step / 2 + 1e-9 || (s.about && gap(r) <= 0.05));
  const best = read.find(exact) ?? [...read].sort((x, y) => gap(x) - gap(y))[0];
  // copied to several decimals, it is one entry of the series: right for its year or wrong, never "close"
  const copied = s.op === '=' && !s.about && s.digits >= 3 && !exact(best);
  const same = (v) => Math.abs(v - s.value) <= s.step / 2 + 1e-9;
  const [near, releases] = copied ? await Promise.all([wbSeries(place.id, best.id, s.year - 10, s.year + 10).catch(() => null), wbReleases(place.id, best.id, s.year).catch(() => [])]) : [null, []];
  // the figure once was the World Bank's for that very year, and has been revised since
  const once = releases.filter((r) => same(r.value)).map((r) => r.release);
  const other = Object.entries(near?.values ?? {}).filter(([y, v]) => !once.length && Number(y) !== s.year && same(v)).map(([y]) => y)
    .sort((x, y) => Math.abs(x - s.year) - Math.abs(y - s.year))[0];
  const verdict = exact(best) ? 'True' : other ? 'False' : s.op === '=' && gap(best) <= 0.01 ? 'Mostly True' : 'False';
  // other publishers differ a little from the World Bank: a near miss is only judged when its series is the one meant (offices also count the unemployed differently)
  if (verdict === 'False' && !other && !s.named && (national || (gap(best) < 0.1 && !SHARED.test(best.id)))) return null;
  const unit = /\.(?:ZS|ZG)$/.test(best.id) ? '%' : '';
  const said = `${s.op === '>' ? 'above ' : s.op === '<' ? 'below ' : s.op === '>=' ? 'at least ' : s.op === '<=' ? 'at most ' : ''}${show(s.value)}${unit}`;
  // one sentence that stands alone: what was measured, where, when and the figure
  const was = `in ${s.year}, ${best.name.replace(/^([A-Z])(?=[a-z])/, (c) => c.toLowerCase())} in ${place.name} was ${show(best.v)}${unit}`;
  const lead = verdict === 'True' ? `The claim is true: ${was}, ${s.op === '=' ? `which agrees with the ${s.about ? 'approximate ' : ''}figure stated, ${said}` : `which is ${said}`}.`
    : once.length && verdict === 'Mostly True' ? `The claim gives a figure since revised: ${s.value}${unit} was the World Bank's for ${s.year} in its ${once.length > 1 ? `releases from ${once[0]} to ${once.at(-1)}` : `${once[0]} release`}, and it now gives ${show(best.v)}${unit}.`
    : other ? `The claim is false: ${s.value}${unit} is the World Bank's figure for ${other}, not ${s.year}. For ${s.year} it gives ${show(best.v)}${unit}.`
    : verdict === 'Mostly True' ? `The claim is close: ${was}, and it states ${said}.`
      : `The claim is false: ${was}, not ${said}.`;
  const facts = read.map((r) => `World Bank, ${r.name}, ${place.name}, ${s.year}: ${show(r.v)}${unit}${r.updated ? ` (data updated ${r.updated})` : ''}.`).join(' ');
  const reasoning = `${lead} ${facts}`;
  return {
    claim, verdict, brief: clip(`${verdict}: ${place.name} ${s.year}: ${show(best.v)}${unit}, claim says ${said}`, 80), answer: `${verdict}. ${reasoning}`, reasoning,
    sources: read.flatMap((r) => [`https://data.worldbank.org/indicator/${r.id}?locations=${place.id}`, `https://api.worldbank.org/v2/country/${place.id}/indicator/${r.id}?format=json&date=${s.year}`]), noRewrite: true,
  };
}

// digits that belong to the name of a figure
const COUNTED = /\bCO2\b|\bDTP3\b|\b(?:aged? )?65\+|\b(?:aged? )?65 (?:and|or|years and) (?:above|over|older)\b/gi;
const THAN = /\b(?:(lower|less|smaller|fewer|shorter|below)|(higher|greater|more|larger|bigger|longer|above))\b[^.;]*?\b(?:than|that of)\b/i;

/** { indicator, year, less, at } from "the fertility rate in A was lower than in B in 2000", or null. `at` is where its "than" ends. */
export function compareClaim(claim) {
  const years = [...new Set(claim.match(/\b(?:19[6-9]\d|20[0-4]\d)\b/g) ?? [])];
  const than = claim.match(THAN);
  if (years.length !== 1 || !than) return null;
  const hit = INDICATORS.find(([re]) => re.test(claim));
  if (!hit || hit[2]?.test(claim) || MONTHS.test(claim)) return null;
  // a size, a negation or a mixed direction is another claim
  const rest = claim.replace(years[0], ' ').replace(COUNTED, ' ').replace(/\bper [\d,]+/gi, ' ').replace(/under[- ]?5/gi, ' ');
  if (/\d|\b(?:not|never|no|nor|isn.t|wasn.t|twice|double|half|times|triple|(?:much|far|slightly|significantly|considerably|substantially)|PPP|forecast\w*|project\w*|expected)\b/i.test(rest)) return null;
  return { indicator: hit[1], year: Number(years[0]), less: Boolean(than[1]), at: than.index + than[0].length };
}

async function compareCheck(claim) {
  const s = compareClaim(claim);
  if (!s) return null;
  const places = await countriesIn(claim);
  if (places.length !== 2) return null;
  const text = claim.toLowerCase();
  const kept = new Set(places.flatMap((p) => p.names).flatMap((n) => n.split(/[^\p{L}'’&]+/u)));
  if ((claim.match(/\b\p{Lu}[\p{L}&'’]*/gu) ?? []).map((w) => w.replace(/['’]s$/, '')).some((w) => !COMMON.test(w) && !kept.has(w.toLowerCase()))) return null;
  if (PART.test(places.flatMap((p) => p.names).reduce((t, n) => t.replaceAll(n, ' '), text))) return null;
  const at = (p) => Math.min(...p.names.map((n) => text.indexOf(n)).filter((i) => i >= 0));
  const [a, b] = [...places].sort((x, y) => at(x) - at(y));
  // "A was lower than B": one named on each side, otherwise which is compared with which is not certain
  if (!(at(a) < s.at && at(b) > s.at)) return null;
  const [ra, rb] = await Promise.all([a, b].map((p) => wbSeries(p.id, s.indicator, s.year, s.year)));
  const va = ra.values[s.year]; const vb = rb.values[s.year];
  if (va == null || vb == null) return null;
  const unit = /\.(?:ZS|ZG)$/.test(s.indicator) ? '%' : '';
  // small figures keep three decimals: 1.999 births per woman is not 2
  const fig = (v) => `${show(va) === show(vb) && va !== vb ? v : Math.abs(v) < 10 ? Number(v.toFixed(3)) : show(v)}${unit}`;
  const verdict = (s.less ? va < vb : va > vb) ? 'True' : 'False';
  const how = va === vb ? 'the same as' : va < vb ? 'lower than' : 'higher than';
  const reasoning = `The claim is ${verdict.toLowerCase()}: in ${s.year}, ${ra.name.replace(/^([A-Z])(?=[a-z])/, (c) => c.toLowerCase())}: ${fig(va)} in ${a.name}, ${how} ${fig(vb)} in ${b.name.replace(/\.$/, '')}. World Bank, ${ra.name}, ${s.year}: ${a.name} ${fig(va)}; ${b.name} ${fig(vb)}${ra.updated ? ` (data updated ${ra.updated})` : ''}.`;
  return {
    claim, verdict, brief: clip(`${verdict}: ${s.year}: ${a.name} ${fig(va)}, ${b.name} ${fig(vb)}`, 80), answer: `${verdict}. ${reasoning}`, reasoning,
    sources: [`https://data.worldbank.org/indicator/${s.indicator}?locations=${a.id}-${b.id}`, `https://api.worldbank.org/v2/country/${a.id};${b.id}/indicator/${s.indicator}?format=json&date=${s.year}`], noRewrite: true,
  };
}

/** A verdict on a rise or fall; an Unverified answer carrying the figures when more is claimed; or null. */
export async function statCheck(claim) {
  const s = statClaim(claim);
  if (!s) return (await compareCheck(claim)) ?? valueCheck(claim);
  const places = await countriesIn(claim);
  if (places.length !== 1) return null;
  const [place] = places;
  const { name, values, updated } = await wbSeries(place.id, s.indicator, s.from, s.to);
  const a = values[s.from]; const b = values[s.to];
  if (a == null || b == null) return null;
  const all = Object.entries(values).sort(([x], [y]) => x - y);
  const facts = `World Bank, ${name}, ${place.name}: ${all.length <= 12 ? all.map(([y, v]) => `${y} ${show(v)}`).join('; ') : `${s.from} ${show(a)}; ${s.to} ${show(b)}`}${updated ? ` (data updated ${updated})` : ''}.`;
  const sources = [`https://data.worldbank.org/indicator/${s.indicator}?locations=${place.id}`, `https://api.worldbank.org/v2/country/${place.id}/indicator/${s.indicator}?format=json&date=${s.from}:${s.to}`];
  const answer = (verdict, lead, noRewrite) => {
    const reasoning = `${lead} ${facts}`;
    return { claim, verdict, brief: clip(`${verdict}: ${place.name} ${show(a)} (${s.from}) to ${show(b)} (${s.to})`, 80), answer: `${verdict}. ${reasoning}`, reasoning, sources, noRewrite };
  };
  if (s.up === null) return answer('Unverified', 'The World Bank publishes the figures below, but the claim says more than whether they rose or fell.', false);
  const holds = s.up ? b > a : b < a;
  const did = a === b ? `was unchanged at ${show(a)}` : `${b > a ? 'rose' : 'fell'} from ${show(a)} in ${s.from} to ${show(b)} in ${s.to}`;
  const between = all.map(([, v]) => v);
  const detour = Math.max(...between) > Math.max(a, b) || Math.min(...between) < Math.min(a, b) ? ' It moved both ways in the years between; the verdict compares the first and last year.' : '';
  return answer(holds ? 'True' : 'False', `The claim is ${holds ? 'true' : 'false'}: in ${place.name}, ${name.replace(/^([A-Z])(?=[a-z])/, (c) => c.toLowerCase())} ${did}.${detour}`, true);
}
