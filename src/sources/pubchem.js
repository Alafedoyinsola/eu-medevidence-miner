// PubChem (NIH National Library of Medicine, NCBI) compound records through the PUG REST API:
// https://pubchem.ncbi.nlm.nih.gov/docs/pug-rest. Open, no key; the service asks for at most
// 5 requests a second, which this miner stays far below.
import { cached, getJson } from '../http.js';

const BASE = 'https://pubchem.ncbi.nlm.nih.gov/rest/pug';
const PROPS = 'Title,MolecularFormula,MolecularWeight,ExactMass,IUPACName,InChIKey,XLogP,HBondDonorCount,HBondAcceptorCount,TPSA,Charge';
const DAY = 24 * 3600_000;

/** The CID PubChem gives for a name, or null when the name is unknown to it. */
export function pubchemCid(name) {
  return cached(`pubchem|name|${name.toLowerCase()}`, DAY, async () => {
    const res = await getJson('PubChem', `${BASE}/compound/name/${encodeURIComponent(name)}/cids/JSON`, { allow404: true });
    const cid = res?.IdentifierList?.CID?.[0];
    return cid ? Number(cid) : null;
  });
}

/** A compound's computed properties and synonyms, or null when the CID does not exist. */
/** The CAS number most depositors give, from PubChem's own CAS section; null when it has none. */
export function commonCas(view) {
  const seen = {};
  for (const [, n] of JSON.stringify(view ?? {}).matchAll(/"String":"(\d{2,7}-\d{2}-\d)"/g)) seen[n] = (seen[n] ?? 0) + 1;
  return Object.entries(seen).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

export function pubchemCompound(cid) {
  return cached(`pubchem|cid|${cid}`, DAY, async () => {
    const props = await getJson('PubChem', `${BASE}/compound/cid/${cid}/property/${PROPS}/JSON`, { allow404: true });
    const p = props?.PropertyTable?.Properties?.[0];
    if (!p) return null;
    const syn = await getJson('PubChem', `${BASE}/compound/cid/${cid}/synonyms/JSON`, { allow404: true }).catch(() => null);
    const synonyms = syn?.InformationList?.Information?.[0]?.Synonym ?? [];
    // a compound can list several: the first synonym is not always the usual one (ibuprofen)
    const listed = synonyms.filter((s) => /^\d{2,7}-\d{2}-\d$/.test(s));
    const view = listed.length > 1 ? await getJson('PubChem', `${BASE.replace('/rest/pug', '/rest/pug_view')}/data/compound/${cid}/JSON?heading=CAS`, { allow404: true }).catch(() => null) : null;
    return {
      cid: Number(p.CID),
      title: p.Title ?? null,
      formula: p.MolecularFormula ?? null,
      weight: p.MolecularWeight != null ? Number(p.MolecularWeight) : null,
      exactMass: p.ExactMass != null ? Number(p.ExactMass) : null,
      iupac: p.IUPACName ?? null,
      inchiKey: p.InChIKey ?? null,
      xlogp: p.XLogP ?? null,
      donors: p.HBondDonorCount ?? null,
      acceptors: p.HBondAcceptorCount ?? null,
      tpsa: p.TPSA ?? null,
      charge: p.Charge ?? null,
      cas: commonCas(view) ?? listed[0] ?? null,
      synonyms: synonyms.slice(0, 200),
      url: `https://pubchem.ncbi.nlm.nih.gov/compound/${p.CID}`,
    };
  });
}
