# EuroMed Evidence: a Telegraph miner

European clinical evidence, read live from the official registers, for Telegraph Season II
**Mission 17 (Healthcare & Life Sciences)**.

| Endpoint | Intent | Sources |
|---|---|---|
| `/trials?question=` | `RESEARCH_QUERY_GENERAL` | EU CTIS (euclinicaltrials.eu), ISRCTN; ClinicalTrials.gov for a named NCT study |
| `/authorisation?claim=` | `FACT_CHECK_GENERAL` | EMA register of centrally authorised medicines, Drugs@FDA, FDA labels and FDA recalls (openFDA), PubChem, UniProt, PubMed systematic reviews, English Wikipedia |

Registered on Telegraph as miner **#6391** (`euromed-evidence`) for those two Intents.
The server also answers `/label?content=&fields=` (EMA EPAR SmPC set against the FDA label, via
openFDA/DailyMed and NLM RxNorm), but it is not registered for `CONTENT_EXTRACTION_GENERAL`: that
Intent's validator asks general document-extraction questions, not medicine ones.

All sources are public and need no key. Nothing is pre-loaded or stale: the EMA register is
cached for 6 hours (EMA refreshes it daily), trial searches for 30 minutes, SmPC text for 24 hours.

## Why it exists

The mission's outcomes 02 and 03 ask for *"phase II and III trials … in the UK and Germany"* and
*"official US and EU product information … contraindications and warning sections"*. Before this
miner, no miner on the network read EU CTIS's trial search, ISRCTN, EMA's product information or
RxNorm. ClinicalTrials.gov misses most EU-only trials, and the **UK is not in CTIS** after Brexit,
so UK trials have to come from ISRCTN.

## What it answers

**Trials.** *"Find registered phase II and III trials for type 2 diabetes in the UK and Germany"*
gives 42 CTIS trials with German sites and 4 ISRCTN trials with UK sites (17 Dec 2026). They come with
counts by status, the most recent trials (EU CT / ISRCTN number, phase, status, countries, enrolment,
sponsor) and a register link for each one. Status labels are CTIS's own codes, each checked against the trial record.

A question that names a ClinicalTrials.gov study, *"Verify NCT02366663 in ClinicalTrials.gov v2: enrollment
count, phase, and whyStopped note"*, is answered from that study's record (API v2), the fields asked for
first: 3 participants (actual), phase 3, terminated, why stopped "Withdrawal of sponsor support", lead
sponsor City of Hope Medical Center. A number ClinicalTrials.gov does not have is reported as such.

**Labels.** `content=Ozempic&fields=contraindications, boxed warning` returns the EMA record (authorised
2018-02-08, Novo Nordisk, ATC A10BJ06), SmPC 4.3 text and the FDA label's contraindications.
It also lists the documented differences: the US label has a thyroid C-cell tumour boxed
warning and an MTC/MEN 2 contraindication, and the EU SmPC has neither. For Xarelto it finds seven
contraindications that only the EU SmPC lists.

**Fact checks.** Each kind of claim is judged on its own public source:

- *EU authorisation*: *"Ozempic is authorised in the EU for weight loss in adolescents"* → `False`, with
  the authorised indication quoted from EMA's register. *"Humira biosimilars are available in Europe"* →
  `True`, judged on the other EU products of adalimumab.
- *FDA approval*: *"Ozempic was approved by the FDA in 2017"* → `True` (NDA209637, 2017-12-05, Drugs@FDA);
  *"approved for X"* is checked against the current FDA label's indications.
- *FDA label requests*: *"The official US FDA product label for omeprazole: verify its generic name, route,
  labeler, effective date, indications and major warnings"* is answered from the original application's
  current prescription label (openFDA drug/label, the DailyMed SPL): Crestor for rosuvastatin, Prilosec
  for omeprazole, with generic name, brand, route, labeler, effective date and the indications, boxed or
  major warnings and contraindications quoted. A route the request states is checked (*"the FDA label for
  Crestor says it is given by intravenous injection"* → `False`). Not dosing advice.
- *FDA recalls*: *"Verify US FDA enforcement record D-0196-2027: the recalling firm, recall classification,
  report date, status, and stated reason for recall"* is answered from the enforcement report itself
  (openFDA drug, food and device enforcement; D, F and Z numbers): Game Changer Products, LLC, Class I,
  reported 2026-12-09, ongoing, with the stated reason, product and distribution. A class, status or date
  the request states is checked (*"D-0196-2027 is a Class II recall that has been completed"* → `False`).
- *Compound chemistry*: *"The NIH PubChem molecular formula and molar mass for amoxicillin (CID 33613)"*,
  *"Paracetamol has the chemical formula C8H9NO3"* → `False` (PubChem gives C8H9NO2). Answered from the
  compound's PubChem record (NIH National Library of Medicine, PUG REST): formula, molecular weight,
  exact mass, CAS number, IUPAC name and InChIKey. A formula, molar mass, CAS number, InChIKey or CID the
  text states is compared with the record (*"PubChem CID 2244 is ibuprofen"* → `False`, it is aspirin).
- *Protein records*: *"UniProt P01308 is the insulin protein of 120 amino acids"* → `False` (UniProt gives 110).
  Answered from the UniProtKB entry: accession, entry name, gene, organism, length, mass and review status.
- *Health effects*: *"Vitamin C prevents the common cold"* → `False`, *"Smoking causes lung cancer"* →
  `True`. The checker searches PubMed for systematic reviews and meta-analyses (randomised trials if
  there are none) whose title names both the subject and the outcome, and reads each one's
  conclusion. Null findings ("no significant", "not associated") are matched before support, a shorter
  illness is not read as prevention, and an absolute claim ("cures") with only partial support is
  `Misleading`. One review, or trials only, never gives a flat `True` or `False`. Every answer cites
  the PMIDs and quotes the sentence it relied on, and says it is an automated reading of the
  authors' conclusions.

- *General claims* (anything else, and health claims with no on-topic review), on English Wikipedia:
  - *Popular myths*: a claim on the topic of an entry in Wikipedia's lists of common misconceptions
    (science, history, arts, Middle Ages) is the myth that entry corrects. *"Humans only use 10% of
    their brains"* → `False`, *"Lightning never strikes the same place twice"* → `False`, with the
    entry quoted. An entry that corrects a date or number the claim does not give is not used.
  - *Facts*: the articles the claim is about (its title words are in the claim). A sentence that states
    every part of the claim, with names and numbers matching exactly and in the claim's order ("capital of
    Canada", not "Canada … capital of Ontario"; passive "written by" allowed), supports it. A sentence
    with the same relation and another name or number beside it, on the same side, contradicts it:
    *"Barcelona is the capital of Spain"* → `False`, *"The Titanic sank in 1915"* → `False` (1912).
    Qualifiers ("mainly", "largest", "first") must appear in the supporting sentence, sentences that call
    the claim a myth or questionable never support it, and an article's lead outweighs its body. A
    contradiction found only deep in an article is not judged on.
  - If Wikipedia or PubMed cannot be read the answer is `Unverified` and says so, never an error.

  Measured on 72 general claims with known answers in four sets, the last 16 never used while
  building it: no `True`/`False`-side verdict contradicted the known answer; 52 were judged correctly and 20 were
  `Unverified` (on the last set, 9 judged and 7 `Unverified`).

- *Claims none of the above settles*, read by a language model, **only when one is configured**
  (see [Optional language model](#optional-language-model)). The service fetches the evidence itself
  (the opening and the closest sentences of up to four Wikipedia articles about the claim, plus what
  the EMA, FDA and PubMed checks found), numbers it, and the model returns a verdict citing it. The
  reasoning names the passages and says which model wrote it; a verdict that rests on the model's
  general knowledge, not on the passages, says so. A model that fails, times out or replies badly
  leaves the rule-based answer in place, so the miner never errors because of it.

Without a model, anything else, including claims with no on-topic review, is `Unverified`, never guessed. On a check
set of 34 claims (18 used while building it, 16 held out) no `True`/`False`-side verdict contradicted
the established answer. Four of the 16 held-out claims (e.g. *"Mobile phones cause brain cancer"*,
where reviews say "brain tumours") found no on-topic review and were `Unverified`, and
*"Statins lower LDL cholesterol"* came out `Mixed` because recent reviews study outcomes beyond LDL.

Failures are explicit: 400 for unreadable input, 404 when no register knows the medicine, and 502 when
a register cannot be read. An unreachable register is never reported as "no trials" or "not authorised".

## Optional language model

Fact checks the rules leave `Unverified` can go to any OpenAI-compatible chat-completions API. Set
these in the host's environment (on Render: the service's *Environment* page), never in the repo:

| Variable | Value |
|---|---|
| `LLM_API_KEY` | the provider's API key |
| `LLM_MODEL` | the model id exactly as the provider lists it |
| `LLM_BASE_URL` | the API root; default `https://api.groq.com/openai/v1`. Google AI Studio: `https://generativelanguage.googleapis.com/v1beta/openai`. OpenRouter: `https://openrouter.ai/api/v1` |
| `LLM2_API_KEY` | Optional second provider, asked when the main model fails or is out of requests. Default Google Gemini (`gemini-3.5-flash-lite`, then `gemini-3.8-flash`); change with `LLM2_BASE_URL` and `LLM2_MODEL`. |

With a model configured, verdicts the rules reach (EMA, FDA, PubMed, Wikipedia) are also reworded
by it: the verdict and sources stay the rule check's own, the model only restates the check's record
in plain English with the correct fact first, and a rewording that reads as the opposite verdict is
discarded. Each fact check writes one log line to the host's log (`{"fc": claim, "verdict", "by":
rules | rules+rewrite | model, "ms"}`), so the claims the node sends can be reviewed there.

With no key or no model the step is off. Each claim makes at most one model call (temperature 0,
30-second limit), and replies are cached for 6 hours.

## Not covered

- Searches by condition do not include trials only on ClinicalTrials.gov (a named NCT study is looked up),
  nor legacy EudraCT trials never transitioned to CTIS.
- Nationally authorised medicines (only EMA's central procedure).
- The automatic label comparison is a text comparison of the cited sections. Check the quoted passages.
- Not prescribing, dosing or enrolment advice.

## Run

```bash
npm install
npm start                 # http://localhost:8787/health
npm test                  # parser unit tests
npm run test:live         # 15 live end-to-end checks against the real registers
npm run validate          # miner.yaml against the live Telegraph node (slug free, intents active, fields mapped)
```

## Deploy and register

1. Deploy: [![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/Alafedoyinsola/eu-medevidence-miner)
   (free plan, from `render.yaml`), or any Node 20+ host / the Dockerfile; it listens on `$PORT`.
   The `keep-warm` workflow pings `/health` every 10 minutes so a free instance does not sleep.
2. Set `base_url` (and `docs.repository`) in `telegraph/miner.yaml`, redeploy, then run
   `BASE_URL=https://your-host npm run test:live` and `npm run validate`.
3. Register on Ethereum Sepolia from your own wallet (testnet; test USDC has no value):

   ```bash
   MINER_KEY=0x... PHASE=prep node scripts/register.js
   MINER_KEY=0x... PHASE=register YAML_URL=https://your-host/miner.yaml INTENTS=RESEARCH_QUERY_GENERAL,FACT_CHECK_GENERAL node scripts/register.js
   # later changes keep the same id:
   MINER_KEY=0x... PHASE=update REGISTRATION_ID=6391 YAML_URL=https://your-host/miner.yaml INTENTS=... node scripts/register.js
   ```

   The script checks that the Diamond address is still the one on anjoman.ai and that the YAML
   it serves is byte-identical to your local file. It simulates each call before sending it.
   Add `DRY_RUN=1` to send nothing.

## Licence

The code is under the [MIT licence](LICENSE). The records it reads belong to their sources and keep
their own terms of use.
