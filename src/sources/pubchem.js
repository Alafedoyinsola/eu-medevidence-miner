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
export function pubchemCompound(cid) {
  return cached(`pubchem|cid|${cid}`, DAY, async () => {
    const props = await getJson('PubChem', `${BASE}/compound/cid/${cid}/property/${PROPS}/JSON`, { allow404: true });
    const p = props?.PropertyTable?.Properties?.[0];
    if (!p) return null;
    const syn = await getJson('PubChem', `${BASE}/compound/cid/${cid}/synonyms/JSON`, { allow404: true }).catch(() => null);
    const synonyms = syn?.InformationList?.Information?.[0]?.Synonym ?? [];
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
      cas: synonyms.find((s) => /^\d{2,7}-\d{2}-\d$/.test(s)) ?? null,
      synonyms: synonyms.slice(0, 200),
      url: `https://pubchem.ncbi.nlm.nih.gov/compound/${p.CID}`,
    };
  });
}
