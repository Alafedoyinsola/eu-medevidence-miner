// Reading a free-text trial question: which condition, which countries, which phases, which status.

// name as CTIS writes it -> [ISO2, aliases...]. UK and Switzerland are not CTIS countries.
export const COUNTRIES = {
  Austria: ['AT'], Belgium: ['BE'], Bulgaria: ['BG'], Croatia: ['HR'], Cyprus: ['CY'],
  Czechia: ['CZ', 'czech republic'], Denmark: ['DK'], Estonia: ['EE'], Finland: ['FI'],
  France: ['FR'], Germany: ['DE', 'deutschland'], Greece: ['GR'], Hungary: ['HU'],
  Iceland: ['IS'], Ireland: ['IE'], Italy: ['IT'], Latvia: ['LV'], Liechtenstein: ['LI'],
  Lithuania: ['LT'], Luxembourg: ['LU'], Malta: ['MT'], Netherlands: ['NL', 'holland', 'the netherlands'],
  Norway: ['NO'], Poland: ['PL'], Portugal: ['PT'], Romania: ['RO'], Slovakia: ['SK'],
  Slovenia: ['SI'], Spain: ['ES'], Sweden: ['SE'],
  'United Kingdom': ['GB', 'uk', 'u.k.', 'britain', 'great britain', 'england', 'scotland', 'wales', 'northern ireland'],
  Switzerland: ['CH'],
};
export const NON_CTIS = new Set(['United Kingdom', 'Switzerland']);
const UK_PARTS = ['United Kingdom', 'England', 'Scotland', 'Wales', 'Northern Ireland'];

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function findCountries(text) {
  const found = new Set();
  const t = ` ${text.toLowerCase()} `;
  for (const [name, [iso, ...aliases]] of Object.entries(COUNTRIES)) {
    const words = [name.toLowerCase(), ...aliases];
    if (words.some((w) => new RegExp(`[^a-z]${esc(w)}[^a-z]`).test(t))) found.add(name);
    // two-letter codes only in capitals, so "in", "no", "is" are not read as countries
    if (new RegExp(`\\b${iso}\\b`).test(text) && !['IS', 'IT', 'NO'].includes(iso)) found.add(name);
  }
  if (/\b(eu|europe|european union|eea)\b/i.test(text) && !found.size) found.add('*EU');
  return [...found];
}

/** Does a registry's country label belong to one of the wanted countries? */
export function countryMatches(label, wanted) {
  const l = String(label).toLowerCase();
  return wanted.some((w) => {
    if (w === '*EU') return !UK_PARTS.some((u) => l === u.toLowerCase()) && Object.keys(COUNTRIES).some((c) => l === c.toLowerCase());
    if (w === 'United Kingdom') return UK_PARTS.some((u) => l === u.toLowerCase());
    if (w === 'Czechia') return l === 'czechia' || l === 'czech republic';
    return l === w.toLowerCase();
  });
}

const ROMAN = { i: 1, ii: 2, iii: 3, iv: 4, 1: 1, 2: 2, 3: 3, 4: 4 };

export function findPhases(text) {
  const out = new Set();
  const re = /phases?\s*((?:iv|i{1,3}|[1-4])\b(?:\s*(?:,|\/|-|&|and|or|to)\s*(?:phase\s*)?(?:iv|i{1,3}|[1-4])\b)*)/gi;
  for (const m of text.matchAll(re)) {
    const nums = m[1].toLowerCase().match(/iv|i{1,3}|[1-4]/g).map((x) => ROMAN[x]);
    if (/\bto\b|-/.test(m[1]) && nums.length === 2) for (let n = nums[0]; n <= nums[1]; n++) out.add(n);
    else nums.forEach((n) => out.add(n));
  }
  return [...out].sort();
}

/** Phase numbers named in a registry's phase text: "Therapeutic confirmatory (Phase III)" -> [3]. */
export function phasesIn(label) {
  const out = new Set();
  for (const m of String(label).matchAll(/phase\s*((?:iv|i{1,3}|[1-4])(?:\s*\/\s*(?:iv|i{1,3}|[1-4]))*)/gi)) {
    for (const x of m[1].toLowerCase().split(/\s*\/\s*/)) out.add(ROMAN[x]);
  }
  return [...out];
}

export function findStatus(text) {
  const t = text.toLowerCase();
  if (/\b(not yet recruiting|recruitment pending)\b/.test(t)) return 'pending';
  if (/\b(currently |actively |now )?recruiting\b|\bopen for (recruitment|enrolment|enrollment)\b/.test(t)) return 'recruiting';
  if (/\b(ongoing|active)\b/.test(t)) return 'ongoing';
  if (/\b(completed|ended|finished|closed)\b/.test(t)) return 'ended';
  return null;
}

const FILLER = new RegExp(
  '\\b(' + [
    'look up', 'clinical\\s?trials\\.gov', 'testing', 'find', 'list', 'show', 'search', 'search for', 'get', 'give me', 'which', 'what', 'are there', 'is there', 'any',
    'registered', 'clinical', 'trials?', 'studies', 'study', 'interventional', 'randomi[sz]ed', 'controlled',
    'compare', 'comparing', 'their', 'study status', 'status', 'inclusion criteria', 'criteria', 'planned outcomes?',
    'outcomes?', 'endpoints?', 'currently', 'actively', 'now', 'recruiting', 'not yet recruiting', 'ongoing', 'active', 'completed', 'ended',
    '(?:using|use|uses|with) (?:it|them|this)', 'please', 'the', 'a', 'an', 'all', 'and', 'or', 'with sites', 'sites', 'countries', 'country', 'registries',
    'are', 'is', 'were', 'was', 'being', 'ctis', 'isrctn', 'eudract', 'register', 'eu', 'europe', 'european union', 'eea', 'patients', 'adults', 'people',
  ].join('|') + ')\\b',
  'gi',
);

/** The condition or intervention the question is about. */
export function findCondition(text) {
  const first = conditionIn(text);
  if (first) return first;
  // "search X for interventional trials in asthma": the words after "for" were all filler, so the next phrase is read
  const rest = String(text).match(/\b(?:trials?|studies)\s+((?:in|for|on|of)\s+.+)$/i);
  return rest ? conditionIn(rest[1]) : first;
}

function conditionIn(text) {
  let t = ` ${text} `;
  // the words after "for/on/of/in patients with/treating" are usually the condition
  const m = t.match(/\b(?:for|on|of|treating|in (?:patients|people|adults|children) with|with)\s+(.+?)(?=\s+(?:in|across|within|at|from|since|during|by)\s|[,.;?]|$)/i);
  if (m) t = m[1];
  t = t.replace(/phases?\s*(?:iv|i{1,3}|[1-4])\b(?:\s*(?:,|\/|-|&|and|or|to)\s*(?:phase\s*)?(?:iv|i{1,3}|[1-4])\b)*/gi, ' ');
  for (const [name, [, ...aliases]] of Object.entries(COUNTRIES)) {
    for (const w of [name, ...aliases]) t = t.replace(new RegExp(`(^|[^a-z])${esc(w)}(?=$|[^a-z])`, 'gi'), '$1 ');
  }
  t = t.replace(/\b(in|for|on|of|with|across)\b/gi, ' ').replace(FILLER, ' ').replace(/[^\p{L}\p{N}\s'-]/gu, ' ');
  return t.replace(/\s+/g, ' ').trim();
}

export function parseTrialQuestion(q) {
  return { condition: findCondition(q), countries: findCountries(q), phases: findPhases(q), status: findStatus(q) };
}
