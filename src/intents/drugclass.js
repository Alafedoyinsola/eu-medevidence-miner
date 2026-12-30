// A registry entry names the drug, seldom its class: "amyloid antibodies" finds a quarter of the trials that
// test one. A question on a class is searched by its members too. Names after "=" are other names of the drug.
const CLASSES = [
  [/\bamyloid\b.*\b(?:antibod|immunotherap|mab)|\banti-?amyloid/i, 'lecanemab=BAN2401, donanemab=LY3002813, aducanumab=BIIB037, gantenerumab, solanezumab=LY2062430, crenezumab, bapineuzumab, remternetug=LY3372993, trontinemab, ponezumab=PF-04360365'],
  [/\bGLP-?\s?1\b|\bglucagon-like peptide/i, 'semaglutide, liraglutide, dulaglutide, exenatide, lixisenatide, albiglutide, tirzepatide, orforglipron, retatrutide, survodutide'],
  [/\bSGLT-?2\b|\bgliflozin/i, 'empagliflozin, dapagliflozin, canagliflozin, ertugliflozin, sotagliflozin, ipragliflozin, bexagliflozin'],
  [/\bDPP-?4\b|\bgliptin/i, 'sitagliptin, linagliptin, saxagliptin, alogliptin, vildagliptin'],
  [/\bPD-?(?:1|L1)\b|\b(?:immune )?checkpoint inhibitor/i, 'pembrolizumab, nivolumab, atezolizumab, durvalumab, avelumab, cemiplimab, dostarlimab, tislelizumab, toripalimab, sintilimab, camrelizumab'],
  [/\bCGRP\b|\bcalcitonin gene/i, 'erenumab, fremanezumab, galcanezumab, eptinezumab, rimegepant, ubrogepant, atogepant, zavegepant'],
  [/\bPCSK9\b/i, 'evolocumab, alirocumab, inclisiran, bococizumab, enlicitide=MK-0616'],
  [/\bJAK\b|\bjanus kinase/i, 'tofacitinib, baricitinib, upadacitinib, ruxolitinib, filgotinib, abrocitinib, fedratinib, ritlecitinib, deucravacitinib, pacritinib, momelotinib'],
  [/\bBTK\b|\bbruton/i, 'ibrutinib, acalabrutinib, zanubrutinib, pirtobrutinib, tolebrutinib, evobrutinib, fenebrutinib, remibrutinib, orelabrutinib'],
  [/\bCDK\s?4(?:\/6)?\b/i, 'palbociclib, ribociclib, abemaciclib, dalpiciclib, trilaciclib'],
  [/\bPARP\b/i, 'olaparib, niraparib, rucaparib, talazoparib, veliparib, fuzuloparib, pamiparib'],
  [/\bKRAS\b.*\binhibitor/i, 'sotorasib, adagrasib, divarasib, glecirasib, fulzerasib, garsorasib, olomorasib'],
  [/\bIL-?17A?\b/i, 'secukinumab, ixekizumab, bimekizumab, brodalumab, netakimab, sonelokimab'],
  [/\bIL-?23\b/i, 'guselkumab, risankizumab, tildrakizumab, mirikizumab, icotrokinra'],
  [/\bTNF\b|\btumou?r necrosis factor/i, 'adalimumab, infliximab, etanercept, golimumab, certolizumab'],
  [/\bCD20\b/i, 'rituximab, ocrelizumab, ofatumumab, obinutuzumab, ublituximab'],
  [/\bcomplement (?:C5 )?inhibitor|\bC5 inhibitor/i, 'eculizumab, ravulizumab, zilucoplan, crovalimab, pozelimab, iptacopan, pegcetacoplan'],
  [/\bFcRn\b/i, 'efgartigimod, rozanolixizumab, nipocalimab, batoclimab'],
  [/\bstatins?$/i, 'atorvastatin, rosuvastatin, simvastatin, pravastatin, pitavastatin, lovastatin, fluvastatin'],
  [/\bSSRIs?\b|\bselective serotonin/i, 'sertraline, fluoxetine, escitalopram, citalopram, paroxetine, fluvoxamine'],
];

/** The drugs of the class a treatment names, each a list of its names, or null when it names no known class. */
export function members(treatment) {
  const c = CLASSES.find(([re]) => re.test(treatment));
  // a drug named beside its class ("the PD-1 inhibitor nivolumab") is what is asked about
  if (!c) return null;
  const all = c[1].split(',').map((x) => x.trim().split('='));
  return all.some((d) => d.some((n) => treatment.toLowerCase().includes(n.toLowerCase()))) ? null : all;
}
export const classQuery = (treatment, drugs) => `"${treatment}" OR ${drugs.flat().join(' OR ')}`;
/** Which of those drugs a trial names among its interventions or in its title. */
export const drugsIn = (t, drugs) => drugs.filter((d) => d.some((n) => `${t.given.join(' ')} ${t.title}`.toLowerCase().includes(n.toLowerCase()))).map((d) => d[0]);
/** The best trial of each drug first, then the rest in their order; trials naming none of them last. */
export function oneEach(ranked, drugs) {
  const seen = new Set(); const first = []; const rest = []; const none = [];
  for (const t of ranked) {
    // a drug given only beside something else (surgery, cells) is seldom in the title
    const lead = drugsIn({ ...t, given: t.given.slice(0, 1) }, drugs);
    if (!lead.length) none.push(t); else if (lead.some((d) => !seen.has(d))) { lead.forEach((d) => seen.add(d)); first.push(t); } else rest.push(t);
  }
  return [...first, ...rest, ...none];
}
