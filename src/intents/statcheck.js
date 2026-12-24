// Claims that a national figure rose or fell between two years ("Zambia, 2004 to 2010: the renewable
// share of final energy consumption rose"), checked against the World Bank's yearly series.
import { clip } from '../http.js';
import { wbCountries, wbSeries } from '../sources/worldbank.js';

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

/** A verdict on a rise or fall; an Unverified answer carrying the figures when more is claimed; or null. */
export async function statCheck(claim) {
  const s = statClaim(claim);
  if (!s) return null;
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
