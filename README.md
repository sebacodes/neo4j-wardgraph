# WardGraph

WardGraph is a hospital **process-audit** tool. It cross-checks clinical records (FHIR R4 bundles) against internal staff email inside an embedded **Relate** property graph (`@relate/relate` 1.6.0, Cypher 25) and flags the gaps: a critical fact in the chart that never reached the area that needed it, a dose that differs between chart and email, a fact in an email that the chart does not reflect, a missing required field, an overdue or unowned task, a medication with no stock-request email, and a restricted medication with no approval email.

It is a proof of concept on **synthetic data** for security reasons (see **Why synthetic data**). It is not a medical device and never recommends treatment.

**Who it is for:** quality / patient-flow coordinators and ward staff who today reconcile the chart and the inbox by hand.

## Try it in 2 minutes

1. Install and start the app (no API key required):
   ```bash
   npm install
   cp .env.example .env
   npm run dev   # -> http://localhost:3000
   ```
2. **Audit tab (`Demo (6)`):** displays **4 findings** (`H1_MISSING_ALLERGY_NOTICE`, `H2_VALUE_DISCREPANCY`, `H6_MISSING_STOCK_REQUEST`, `H7_MISSING_AUTHORITY_APPROVAL`).
3. **Test Custom Email:**
   - Load **preset `a`** (`EP-0001`, Nursing → Pharmacy, 26h) and click **Extract & Audit** → `H1_MISSING_ALLERGY_NOTICE` appears in **Resolved**.
   - Load **preset `c`** (`EP-0001`, Nursing → Pharmacy, 1h) and click **Extract & Audit** → `H1_MISSING_ALLERGY_NOTICE` stays in **Still open** (sent 29h after the allergy was charted, outside the 24h window).
   - Presets **`a`–`g`** run offline without an API key (`Rule-based (offline)`); preset **`h`** (Spanish, bed-only reference) requires `GEMINI_API_KEY` (`Live Gemini`).
4. **Graph tab (`SYN-E-0001`):** inspect the provenance chain `Ficha -[:DOCUMENTS]-> Episode -[:OF]-> Patient`, with chart facts (`source = 'ficha'`) rendered in blue and email-only facts (`source = 'email'`) rendered in amber.

## Setup

Requires **Node.js 22+**.

```bash
npm install
cp .env.example .env   # set GEMINI_API_KEY (optional) and GEMINI_MODEL=gemini-3.5-flash
npm run dev            # UI + API on http://localhost:3000
npm test               # unit checks, cohort evaluation, robustness check, scale benchmark
npm run export:graph   # writes a persistent Relate store: data/wardgraph-demo.rl
```

`npm test` regenerates `docs/eval-report.md` from real measurements. Without `GEMINI_API_KEY`, the UI disables **Live Gemini** (`Live Gemini disabled — add GEMINI_API_KEY to .env (optional)`) and defaults the sandbox to **Rule-based (offline)**.

## What the controls mean

- **Dataset (`Demo (6)` / `Dev (200)`):** two synthetic cohorts selectable in the Audit view (`SEED=42`). The **Held-out** cohort (`120` episodes, `SEED=1337`) appears in the **Benchmarks** tab and `npm test`.
- **Source (`Local Files` vs. `FHIR + Mail API`):** reads the same synthetic data either directly in-process or over loopback HTTP endpoints (`/fhir/r4/Bundle`, `/mail/imap/messages`)—these endpoints are a loopback stand-in, not a real FHIR server or IMAP mailbox.
- **Extractor (`Rule-based (offline)` vs. `Live Gemini`):** `Rule-based (offline)` (code identifier `replay`) is a deterministic regex baseline that runs without an API key; `Live Gemini` calls `GEMINI_MODEL` (default `gemini-3.5-flash`) with a closed-vocabulary JSON schema and requires `GEMINI_API_KEY`.

## Inspect the Relate store

`npm run export:graph` builds the 6-episode demo graph into a single Relate file, `data/wardgraph-demo.rl` (committed to this repo so you can inspect it directly). It holds the clinical records, extracted email facts, the rules, and the findings, all connected.

Query it from Node:

```ts
import { Database } from '@relate/relate';
const db = Database.open('data/wardgraph-demo.rl');
const conn = db.connect();
console.log(conn.query(`
  MATCH (f:Finding)-[:RAISED_BY]->(r:Rule)
  RETURN f.type AS type, r.id AS rule, r.area AS expected_area, r.within_hours AS within_hours
`).rows);
console.log(conn.query(`
  MATCH (f:Finding)-[:EVIDENCED_BY]->(fi:Ficha)-[:DOCUMENTS]->(ep:Episode)-[:OF]->(p:Patient)
  RETURN f.type AS type, ep.id AS episode, p.name AS patient
`).rows);
conn.close?.(); db.close();   // close before reopening: the store is single-writer
```

Expected: four findings (`H1_MISSING_ALLERGY_NOTICE`, `H2_VALUE_DISCREPANCY`, `H6_MISSING_STOCK_REQUEST`, `H7_MISSING_AUTHORITY_APPROVAL`), one per demo fault scenario. The store has 89 nodes and 123 relationships.

## How Relate is used

All clinical audit logic executes directly inside Relate (`@relate/relate`, Cypher 25) via the declarative queries in [`queries/`](queries/) (see [`docs/queries.md`](docs/queries.md)):

- **Provenance traversal:** every clinical fact links along `(:Fact)-[:RECORDED_IN]->(:Ficha)-[:DOCUMENTS]->(:Episode)-[:OF]->(:Patient)`, tying each chart entry back to its encounter and patient.
- **`NOT EXISTS` gap detection:** `queries/h1_h6_h7_expect_communication.cypher` uses `NOT EXISTS { MATCH (f)-[:MENTIONED_IN]->(e:Email)-[:INVOLVES {role: r.role}]->(:Area {name: r.area}) ... }` to flag critical facts whose expected inter-area notice never arrived inside the rule's time window (`within_hours`), and `queries/h3_unrecorded_fact.cypher` uses `NOT EXISTS { MATCH (f)-[:RECORDED_IN]->(:Ficha) }` to catch email-reported facts missing from the chart.
- **Rules as graph nodes:** `Rule` (`config/rules.yaml`) and `RequiredField` (`config/required_fields.yaml`) are ingested as nodes and matched in Cypher. Findings H1, H6, and H7 are evaluated by one generic query parameterized by `Rule` nodes, so adding an expectation requires data, not code (demonstrated live in the **Rules** tab).
- **Materialized evidence edges:** each detected `Finding` is written back into the graph with `(:Finding)-[:ON]->(Fact|Task|Episode)`, `(:Finding)-[:EVIDENCED_BY]->(Ficha|Email)`, and `(:Finding)-[:RAISED_BY]->(Rule|RequiredField)` edges.

## What connects to what

| Node | Meaning |
| --- | --- |
| `Patient`, `Episode`, `Ficha` | Person, one care episode, and its clinical record |
| `Fact` | A canonical clinical fact (`ALLERGY_NEW`, `DOSE`, `STOCK_OUT`, `APPROVAL_REQUIRED`, …) with `source` (`'ficha'` or `'email'`) |
| `Email`, `Area` | An internal message and the hospital areas involved |
| `Medication`, `Task` | Catalog item with synonyms; follow-up action |
| `Rule`, `RequiredField` | Audit rules **as data**, loaded from `config/*.yaml` |
| `Finding` | A detected gap, linked to its evidence |

Relationships: `(Episode)-[:OF]->(Patient)`, `(Ficha)-[:DOCUMENTS]->(Episode)`, `(Fact)-[:ABOUT]->(Episode)`, `(Fact)-[:RECORDED_IN]->(Ficha)`, `(Fact)-[:MENTIONED_IN {stated_value_norm, assertion}]->(Email)`, `(Email)-[:INVOLVES {role}]->(Area)`, `(Email)-[:LINKED_TO]->(Episode)`, `(Fact)-[:REFERS_TO]->(Medication)`, `(Task)-[:OWNED_BY]->(Area)`, `(Finding)-[:ON]->(Fact|Task|Episode)`, `(Finding)-[:EVIDENCED_BY]->(Ficha|Email)`, `(Finding)-[:RAISED_BY]->(Rule|RequiredField)`.

**Chart vs. email provenance:** facts ingested from the clinical record carry `source = 'ficha'` and link via `(:Fact)-[:RECORDED_IN]->(:Ficha)-[:DOCUMENTS]->(:Episode)-[:OF]->(:Patient)`. Facts reported only in staff email (for example an uncharted allergy in H3) carry `source = 'email'`, lack a `RECORDED_IN` edge to `Ficha`, and link only via `(:Fact)-[:MENTIONED_IN]->(:Email)`. The Graph tab highlights chart facts in blue and email-only facts in dashed amber.

## Architecture

```
FHIR bundle  --\
                +--> canonical events --> extractor --> facts + links --> Relate graph <-- rules (config/*.yaml)
Staff email  --/                                                              |
                                                                              v
                                                       Cypher queries (queries/*.cypher) --> Finding nodes + evidence
```

- **Adapters** (`src/audit/adapters/`): the core never imports a concrete source. `FilesAdapter` reads generated bundles and emails; `ApiAdapter` reads the same data over HTTP from this app's loopback endpoints (`/fhir/r4/Bundle`, `/mail/imap/messages`). Both go through the same mapper.
- **Single inbound mail path (`mail_inbound` -> `ingest_email`):** inbound payloads (`POST /mail/inbound`) and sandbox tests (`POST /api/try-email`) both flow through `parseInboundMail()` (`src/audit/adapters/mail_inbound.ts`, mapping provider `From`/`To`/`Subject`/`Date`/`Message-ID`/`In-Reply-To`/`body` fields from IMAP IDLE, Gmail push, or Microsoft Graph webhooks into canonical `RawEmailEvent`s) and `ingestInboundEmail()` (`src/audit/core/ingest_email.ts`: `1 EXTRACT -> 2 LINK -> 3 WRITE -> 4 AUDIT`).
  - `POST /mail/inbound` is a **reference implementation**: in this demo it is stateless (rebuilds the demo graph per request) and unauthenticated; in production it would write to a persistent Relate store and authenticate the webhook.
  ```bash
  curl -X POST http://localhost:3000/mail/inbound \
    -H "Content-Type: application/json" \
    -d '{"From":"nursing.station@synthetic-hospital.example","To":"pharmacy@synthetic-hospital.example","Subject":"Allergy notice SYN-E-0001","body":"Patient Elena Perez (SYN-E-0001, bed 12) has a new allergy to Penicillin.","sentHoursAgo":26}'
  ```
- **Extractor modes:**
  - `Rule-based (offline)` (code identifier `replay`) is a **deterministic rule-based baseline** (regular expressions), not recorded LLM output. It exists so the project runs offline without an API key and recognizes the wording used by the synthetic generator (see `docs/eval-report.md`, section 3).
  - `Live Gemini` calls `GEMINI_MODEL` (default `gemini-3.5-flash`) with a closed-vocabulary JSON schema. It is available for the 22-email demo cohort and the custom email sandbox (requires `GEMINI_API_KEY`).
- **Safe linking:** an email that matches several patients by surname alone is marked `unlinked_review` instead of guessed.
- **Dose normalization:** `0.5 g c/8h` and `500 mg q8h` compare as equal, avoiding false discrepancies.
- **Future work:** concurrent writers using Relate transactions (not implemented; the current prototype uses single-writer `:memory:` graphs per request or single-writer `.rl` exports).

## Why synthetic data

This project audits clinical records against internal hospital team communications. Real versions of these records contain sensitive protected health information and reveal internal clinical workflows. We did not use real records and did not attempt de-identification of free-text clinical email, where residual identifiers could expose patients.

All data is generated deterministically (`SEED=42` demo/dev, `1337` held-out, `9001` scale):

- **Clinical layer:** synthetic FHIR R4 bundles with `SYN-` identifiers.
- **Process layer:** a catalog of 16 medications with synonyms, stock-out and approval states, and 7 hospital areas.
- **Communication layer:** noisy internal emails on `.example` domains, reply threads, and about 60% irrelevant operational messages.

## What the evaluation does and does not show

- `npm test` reports precision and recall of 1.00 on the `dev` and `held-out` cohorts. **Both come from the same generator and the rule-based (`replay`) extractor was written alongside it, so this shows the queries, linking, and finding logic are consistent with the generator's ground truth, not that extraction generalizes.**
- On 8 hand-written paraphrased emails (English and Spanish) outside the generator's wording, the rule-based baseline extracts 0 of 8. Paraphrase handling is the job of the Live Gemini mode, which has **not** been measured at scale.
- Synthetic emails always carry an explicit episode ID; real emails usually do not.
- Not proven: accuracy on real hospital text, real EHR schemas (HL7 v2, vendor systems), clinical validity, or regulatory compliance.

## AI assistance

- The application code was generated with Google AI Studio and then reviewed and corrected.
- At runtime, `Live Gemini` mode uses `@google/genai` with `GEMINI_MODEL` (default `gemini-3.5-flash`) for structured closed-vocabulary extraction.

## License

See [LICENSE](LICENSE).
