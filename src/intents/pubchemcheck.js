// Requests and claims about a compound's chemistry ("The NIH PubChem molecular formula and molar
// mass (g/mol) for amoxicillin (CID 33613)", "Caffeine has the molecular formula C8H10N4O2"),
// answered from the compound's own PubChem record. Values the text states (formula, molar mass,
// CAS number, InChIKey, CID) are compared with the record.
import { clip } from '../http.js';
import { pubchemCid, pubchemCompound } from '../sources/pubchem.js';

export const PUBCHEM_REQUEST = /\bpubchem\b|\bCID\s*[:#]?\s*\d|\b(?:molecular formula|chemical formula|molecular weight|molar mass|monoisotopic mass|exact mass|iupac name|inchi ?key|cas (?:registry )?(?:number|no\.?|rn))\b/i;

const PROPERTY_WORDS = /\b(?:pubchem|nih|ncbi|molecular|formula|weight|molar|mass|monoisotopic|exact|iupac|name|inchi ?key|cas|registry|number|cid|g\/mol|chemical|compound|properties|property|record|official|value|values|according)\b/i;
const SUB = { '₀': '0', '₁': '1', '₂': '2', '₃': '3', '₄': '4', '₅': '5', '₆': '6', '₇': '7', '₈': '8', '₉': '9' };
const ELEMENTS = new Set('H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As Se Br Kr Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu Hf Ta W Re Os Ir Pt Au Hg Tl Pb Bi Po At Rn Fr Ra Ac Th Pa U Np Pu Am'.split(' '));

/** Element counts of a formula like "C16H19N3O5S", or null when it is not one. */
export function parseFormula(text) {
  const f = String(text).replace(/[₀-₉]/g, (c) => SUB[c]);
  if (!/^(?:[A-Z][a-z]?\d*)+$/.test(f)) return null;
  const counts = {};
  for (const [, el, n] of f.matchAll(/([A-Z][a-z]?)(\d*)/g)) {
    if (!ELEMENTS.has(el)) return null;
    counts[el] = (counts[el] ?? 0) + (n ? Number(n) : 1);
  }
  return counts;
}
const sameFormula = (a, b) => {
  const x = parseFormula(a);
  const y = parseFormula(b);
  if (!x || !y) return false;
  const keys = new Set([...Object.keys(x), ...Object.keys(y)]);
  return [...keys].every((k) => x[k] === y[k]);
};

/** Formulas the text states: element tokens with at least one digit and two elements ("C9H8O4"). */
export function statedFormulas(text) {
  const t = String(text).replace(/[₀-₉]/g, (c) => SUB[c]);
  return [...t.matchAll(/\b(?:[A-Z][a-z]?\d*){2,}\b/g)].map((m) => m[0]).filter((f) => /\d/.test(f) && !/^CID\d*$/.test(f) && parseFormula(f) && Object.keys(parseFormula(f)).length >= 2);
}

/** Masses the text states: a number with g/mol, Da or amu after it, or after "mass"/"weight". */
export function statedMasses(text) {
  const out = [];
  const t = String(text).replace(/\bCID\s*[:#]?\s*\d+/gi, ' ');
  for (const m of t.matchAll(/(\d+(?:[.,]\d+)?)\s*(?:g\s*\/\s*mol|g\s*·?\s*mol(?:-1|⁻¹)|grams? per mole|daltons?|da|amu|u)\b/gi)) out.push(Number(m[1].replace(',', '.')));
  for (const m of t.matchAll(/\b(?:mass|weight)\b[^.\d]{0,30}?(\d+(?:\.\d+)?)/gi)) {
    const v = Number(m[1]);
    if (!out.includes(v)) out.push(v);
  }
  return out.filter((v) => v > 1);
}

/** Compound names the text names, most likely first, and a CID if it gives one. */
export function pubchemSubjects(text) {
  const cid = text.match(/\bCID\s*[:#]?\s*(\d{1,10})\b/i)?.[1];
  const names = [];
  const add = (s) => {
    let n = String(s ?? '').replace(/\(.*?\)/g, ' ').replace(/^(?:the|a|an)\s+/i, '').replace(/[\s,;:.?!]+$/, '').replace(/\s+/g, ' ').trim();
    n = n.replace(/\s+(?:is|are|has|was|according)\b.*$/i, '').trim();
    if (!n || n.length > 60 || PROPERTY_WORDS.test(n) || /^(?:what|which|how|who|is|does|do|give|list|state|verify|confirm|check)$/i.test(n) || statedFormulas(n).length || /^\d/.test(n)) return;
    if (!names.some((x) => x.toLowerCase() === n.toLowerCase())) names.push(n);
  };
  // "CID 2244 is ibuprofen", "CID 2244 corresponds to aspirin"
  const cidIs = text.match(/\bCID\s*[:#]?\s*\d+\s+(?:is|=|corresponds to|refers to|belongs to)\s+([A-Za-z][\w\s-]*?)\s*(?=[.?!,;]|$)/i);
  if (cidIs) add(cidIs[1]);
  for (const m of text.matchAll(/\b(?:for|of)\s+([A-Za-z0-9][\w\s'-]*?)\s*(?=\(|[.?!:;,]|$|\s+(?:is|are|has|was|according|in|on|from|as|and|equals?)\b)/gi)) add(m[1]);
  // "Caffeine has the molecular formula ...", "Aspirin's molar mass is ..."
  const lead = text.match(/^(?:the\s+)?([A-Za-z0-9][\w-]*(?:\s+[A-Za-z][\w-]*){0,3}?)(?:'s|’s|\s+(?:has|is|was|weighs|with))\b/i);
  if (lead) add(lead[1]);
  // names in parentheses: "acetaminophen (paracetamol)"
  for (const m of text.matchAll(/\(([A-Za-z][\w\s-]{2,40})\)/g)) add(m[1]);
  return { cid: cid ? Number(cid) : null, names: names.slice(0, 4) };
}

const fmtMass = (v) => (v == null ? null : Number(v.toFixed(4)).toString());

/** The answer, or null when no PubChem compound could be found (the caller goes on). */
export async function pubchemCheck(claim) {
  const { cid: statedCid, names } = pubchemSubjects(claim);
  let compound = null;
  let named = null;
  if (statedCid) compound = await pubchemCompound(statedCid).catch(() => null);
  if (!compound) {
    for (const n of names) {
      const cid = await pubchemCid(n).catch(() => null);
      if (cid) {
        compound = await pubchemCompound(cid).catch(() => null);
        if (compound) { named = n; break; }
      }
    }
  } else {
    named = names.find((n) => compound.synonyms.some((s) => s.toLowerCase() === n.toLowerCase())) ?? null;
  }
  if (!compound) return null;

  const c = compound;
  const wrong = [];
  // a CID that names a different compound than the one the text names
  if (statedCid && names.length && !named) {
    const other = await pubchemCid(names[0]).catch(() => null);
    if (other && other !== c.cid) wrong.push(`CID ${statedCid} is ${c.title}, not ${names[0]} (PubChem gives ${names[0]} as CID ${other})`);
  }
  for (const f of statedFormulas(claim)) {
    if (c.formula && !sameFormula(f, c.formula)) wrong.push(`the molecular formula is ${c.formula}, not ${f}`);
  }
  for (const m of statedMasses(claim)) {
    const near = (ref) => ref != null && Math.abs(m - ref) <= Math.max(0.05, ref * 0.003);
    if (!near(c.weight) && !near(c.exactMass)) wrong.push(`the molecular weight is ${fmtMass(c.weight)} g/mol (monoisotopic mass ${fmtMass(c.exactMass)} Da), not ${m}`);
  }
  const cas = claim.match(/\b\d{2,7}-\d{2}-\d\b/)?.[0];
  if (cas && !c.synonyms.includes(cas)) wrong.push(`the CAS number is ${c.cas ?? 'not listed'}, not ${cas}`);
  const key = claim.match(/\b[A-Z]{14}-[A-Z]{10}-[A-Z]\b/)?.[0];
  if (key && c.inchiKey && key !== c.inchiKey) wrong.push(`the InChIKey is ${c.inchiKey}, not ${key}`);

  const facts = [
    `molecular formula ${c.formula}`,
    `molecular weight (molar mass) ${fmtMass(c.weight)} g/mol`,
    c.exactMass != null ? `exact (monoisotopic) mass ${fmtMass(c.exactMass)} Da` : null,
    c.cas ? `CAS number ${c.cas}` : null,
    c.iupac ? `IUPAC name ${clip(c.iupac, 160)}` : null,
    c.inchiKey ? `InChIKey ${c.inchiKey}` : null,
    c.xlogp != null ? `XLogP ${c.xlogp}` : null,
    c.donors != null ? `${c.donors} hydrogen-bond donors and ${c.acceptors} acceptors` : null,
  ].filter(Boolean).join('; ');
  const record = `PubChem's record for ${c.title} (CID ${c.cid}) gives: ${facts}. Source: PubChem, NIH National Library of Medicine (computed properties of the compound record).`;

  // properties the text asks about beyond formula and mass, named in the first sentence
  const extra = [
    /\bcas\b/i.test(claim) && c.cas ? `CAS number ${c.cas}` : null,
    /\biupac\b/i.test(claim) && c.iupac ? `IUPAC name ${clip(c.iupac, 160)}` : null,
    /\binchi ?key\b/i.test(claim) && c.inchiKey ? `InChIKey ${c.inchiKey}` : null,
    /\b(?:exact|monoisotopic) mass\b/i.test(claim) && c.exactMass != null ? `exact mass ${fmtMass(c.exactMass)} Da` : null,
  ].filter(Boolean);
  const asked = extra.length ? `, with ${extra.join(', ')}` : '';
  const verdict = wrong.length ? 'False' : 'True';
  const lead = wrong.length
    ? `The stated value does not match PubChem: ${wrong.join('; ')}.`
    : `PubChem confirms that ${c.title} (CID ${c.cid}) has the molecular formula ${c.formula} and a molar mass of ${fmtMass(c.weight)} g/mol${asked}.`;
  const reasoning = `${lead} ${record}`;
  return { claim, verdict, brief: clip(`${verdict}: PubChem, ${c.title}`, 80), answer: `${verdict}. ${reasoning}`, reasoning, sources: [c.url], noRewrite: true };
}

export const metalFirst = (f) => String(f ?? '').replace(/^((?:Cl|Br|F|I|H)\d*)((?:Li|Na|K|Rb|Cs|Mg|Ca|Sr|Ba|Zn|Fe|Cu|Ag|Al)\d*)$/, '$2$1');
const PROPERTY = /\b(?:molecular formula|chemical formula|molecular weight|molecular mass|molar mass|monoisotopic mass|exact mass|iupac name|inchi ?key|cas (?:registry )?(?:number|no\.?|rn))\b/i;
/** "What is the molar mass of caffeine?": the value asked for, first. Null for anything but one compound's own property. */
export async function compoundAnswer(question) {
  if (!PROPERTY.test(question) || /\b(?:trials?|stud(?:y|ies)|papers?|articles?|compare|difference|versus|vs\.?|why|how (?:do|does|can|to))\b/i.test(question)) return null;
  if (/\b(?:of|for)\s+[\w-]+(?:\s*,\s*[\w-]+)*,?\s+(?:and|or)\s+(?!(?:its?|the|what|cas|iupac|molar|molecular|inchi)\b)[a-z]/i.test(question)) return null;
  const { cid, names } = pubchemSubjects(question);
  let c = cid ? await pubchemCompound(cid).catch(() => null) : null;
  for (const n of c ? [] : names) {
    const id = await pubchemCid(n).catch(() => null);
    c = id ? await pubchemCompound(id).catch(() => null) : null;
    if (c) break;
  }
  if (!c) return null;
  const title = (c.title[0].toUpperCase() + c.title.slice(1)).replace(/,\s*\([^)]*\)-?$/, '');
  // PubChem sorts a salt's elements by letter (ClNa); it is written metal first
  c = { ...c, formula: metalFirst(c.formula) };
  const asked = [
    /\b(?:molecular weight|molecular mass|molar mass)\b/i.test(question) && c.weight != null ? `a molar mass (molecular weight) of ${fmtMass(c.weight)} g/mol` : null,
    /\b(?:molecular|chemical) formula\b/i.test(question) && c.formula ? `the molecular formula ${c.formula}` : null,
    /\b(?:monoisotopic|exact) mass\b/i.test(question) && c.exactMass != null ? `an exact (monoisotopic) mass of ${fmtMass(c.exactMass)} Da` : null,
    /\bcas\b/i.test(question) && c.cas ? `the CAS number ${c.cas}` : null,
    /\biupac\b/i.test(question) && c.iupac ? `the IUPAC name ${c.iupac}` : null,
    /\binchi ?key\b/i.test(question) && c.inchiKey ? `the InChIKey ${c.inchiKey}` : null,
  ].filter(Boolean);
  if (!asked.length) return null;
  const more = [c.formula && !/formula/i.test(question) ? `formula ${c.formula}` : null, c.weight != null && !/molar mass|molecular (?:weight|mass)/i.test(question) ? `molar mass ${fmtMass(c.weight)} g/mol` : null, c.cas && !/\bcas\b/i.test(question) ? `CAS number ${c.cas}` : null].filter(Boolean);
  const said = asked.length > 1 ? `${asked.slice(0, -1).join(', ')} and ${asked.at(-1)}` : asked[0];
  return {
    answer: `${title} has ${said} [1].${more.length ? ` The same record gives ${more.join(' and ')} [1].` : ''} Source: [1] PubChem, NIH National Library of Medicine, CID ${c.cid} (${c.url}), read live.`,
    brief: clip(`${title}: ${asked[0].replace(/^(?:an?|the) /, '')}`, 80), source_count: 1, sources: [c.url],
  };
}
