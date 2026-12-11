# WardGraph

WardGraph is a hospital **process-audit** tool. It cross-checks clinical records (FHIR R4 bundles) against internal staff email inside an embedded **Relate** property graph (`@relate/relate` 1.6.0, Cypher 25) and flags the gaps: a critical fact in the chart that never reached the area that needed it, a dose that differs between chart and email, a fact in an email that the chart does not reflect, a missing required field, an overdue or unowned task, a medication with no stock-request email, and a restricted medication with no approval email.

It is a proof of concept on **synthetic data** for security reasons see 'Why synthetic data'. It is not a medical device and never recommends treatment.

**Who it is for:** quality / patient-flow coordinators and ward staff who today reconcile the chart and the inbox by hand.

## Try it in 2 minutes

```bash
npm install
npm run dev            # UI + API on http://localhost:3000
npm test               # unit checks, cohort evaluation, robustness check, scale benchmark
npm run export:graph   # writes a persistent Relate store: data/wardgraph-demo.rl
```

`npm test` regenerates `docs/eval-report.md` from real measurements.

## Inspect the Relate store

`npm run export:graph` builds the 6-episode demo graph into a single Relate file, `data/wardgraph-demo.rl` (also committed to this repo, so you can inspect it without running anything). It holds the clinical records, extracted email facts, the rules and the findings, all connected.

Query it from Node:

```ts
import { Database } from '@relate/relate';
const db = Database.open('data/wardgraph-demo.rl');
const conn = db.connect();
console.log(conn.query(`
  MATCH (f:Finding)-[:RAISED_BY]->(r:Rule)
  RETURN f.type AS type, r.id AS rule, r.area AS expected_area, r.within_hours AS within_hours
`).rows);
conn.close?.(); db.close();   // close before reopening: the store is single-writer
```

Or with the Relate CLI (flags as documented on relatedb.ai; not tested by the authors against this file):

```bash
relate --database data/wardgraph-demo.rl --read-only --mode envelope \
  "MATCH (f:Finding)-[:EVIDENCED_BY]->(fi:Ficha) RETURN f.type AS type, fi.episode_id AS episode"
```

Expected: four findings (`H1_MISSING_ALLERGY_NOTICE`, `H2_VALUE_DISCREPANCY`, `H6_MISSING_STOCK_REQUEST`, `H7_MISSING_AUTHORITY_APPROVAL`), one per demo scenario. The store has 89 nodes and 117 relationships.

## What connects to what

| Node | Meaning |
| --- | --- |
| `Patient`, `Episode`, `Ficha` | Person, one care episode, and its clinical record |
| `Fact` | A canonical clinical fact (`ALLERGY_NEW`, `DOSE`, `STOCK_OUT`, `APPROVAL_REQUIRED`, …) |
| `Email`, `Area` | An internal message and the hospital areas involved |
| `Medication`, `Task` | Catalog item with synonyms; follow-up action |
| `Rule`, `RequiredField` | Audit rules **as data**, loaded from `config/*.yaml` |
| `Finding` | A detected gap, linked to its evidence |

Relationships: `(Episode)-[:OF]->(Patient)`, `(Fact)-[:ABOUT]->(Episode)`, `(Fact)-[:RECORDED_IN]->(Ficha)`, `(Fact)-[:MENTIONED_IN {stated_value_norm, assertion}]->(Email)`, `(Email)-[:INVOLVES {role}]->(Area)`, `(Email)-[:LINKED_TO]->(Episode)`, `(Fact)-[:REFERS_TO]->(Medication)`, `(Task)-[:OWNED_BY]->(Area)`, `(Finding)-[:ON]->(Fact)`, `(Finding)-[:EVIDENCED_BY]->(Ficha|Email)`, `(Finding)-[:RAISED_BY]->(Rule)`.

The detections are plain Cypher in [`queries/`](queries/) and run inside Relate (see [`docs/queries.md`](docs/queries.md)). Findings H1, H6 and H7 are **one generic query** parameterized by three `Rule` nodes, so a new expectation needs a new rule, not new code. The Rules tab adds one live.

## Architecture

```
FHIR bundle  --\
                +--> canonical events --> extractor --> facts + links --> Relate graph <-- rules (config/*.yaml)
Staff email  --/                                                              |
                                                                              v
                                                       Cypher queries (queries/*.cypher) --> Finding nodes + evidence
```

- **Adapters** (`src/audit/adapters/`): the core never imports a concrete source. `FilesAdapter` reads generated bundles and emails; `ApiAdapter` reads the same data over HTTP from this app's own endpoints (`/fhir/r4/Bundle`, `/mail/imap/messages`). Both go through the same mapper. **These endpoints are a loopback stand-in, not a real FHIR server or IMAP mailbox**; connecting a real source means writing an adapter that emits the same canonical events.
- **Extractor modes:**
  - `Replay` is a **deterministic rule-based baseline** (regular expressions), not recorded LLM output. It exists so the project runs offline without an API key. It recognizes the wording used by the synthetic generator and little else (see `docs/eval-report.md`, section 3).
  - `Live Gemini` calls a Gemini model with a closed-vocabulary JSON schema. It is available for the 22-email demo cohort and the custom email box (needs `GEMINI_API_KEY`).
- **Safe linking:** an email that matches several patients by surname alone is marked `unlinked_review` instead of guessed.
- **Dose normalization:** `0.5 g c/8h` and `500 mg q8h` compare as equal, avoiding false discrepancies.

## Why synthetic data

This project audits clinical records against internal hospital team communications. Real versions of these records contain sensitive protected health information and reveal internal clinical workflows. We did not use real records and did not attempt de-identification of free-text clinical email, where residual identifiers could expose patients.

All data is generated deterministically (`SEED=42` demo/dev, `1337` held-out, `9001` scale):

- **Clinical layer:** synthetic FHIR R4 bundles with `SYN-` identifiers.
- **Process layer:** a catalog of 16 medications with synonyms, stock-out and approval states, and 7 hospital areas.
- **Communication layer:** noisy internal emails on `.example` domains, reply threads, and about 60% irrelevant operational messages.

## What the evaluation does and does not show

- `npm test` reports precision and recall of 1.00 on the `dev` and `held-out` cohorts. **Both come from the same generator and the replay extractor was written alongside it, so this shows the queries, linking and finding logic are consistent with the generator's ground truth, not that extraction generalizes.**
- On 8 hand-written paraphrased emails (English and Spanish) outside the generator's wording, the replay baseline extracts 0 of 8. Paraphrase handling is the job of the Live Gemini mode, which has **not** been measured at scale.
- Synthetic emails always carry an explicit episode ID; real emails usually do not.
- Not proven: accuracy on real hospital text, real EHR schemas (HL7 v2, vendor systems), clinical validity, or regulatory compliance.

## AI assistance

- The application code was generated with Google AI Studio and then reviewed and corrected.
- At runtime, `Live Gemini` mode uses a Gemini model for structured extraction. [Edit: confirm the exact model name you use.]
- [Edit: list any other AI tools used and any reused code or libraries.]

## License

See [LICENSE](LICENSE).
