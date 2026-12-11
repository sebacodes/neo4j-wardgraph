# Architecture Decisions Log

## 2026-12-11 — Embedded Relate (@relate/relate v1.6.0) in Full-Stack TypeScript
- **Decision**: Integrated the official embedded Relate database engine (`@relate/relate` v1.6.0, Cypher 25) directly into the Express + TypeScript backend (`src/audit/graph/engine.ts`), executing the declarative Cypher files from `/queries/*.cypher`.
- **Rationale**: The container environment runs Node.js 22 and Express on port 3000 without Docker or `openssh-client` for the CLI signature verifier, while `@relate/relate` embeds the exact Rust Cypher 25 engine natively inside Node.js. Using `:memory:` stores per audit run keeps concurrent HTTP requests lock-free while preserving identical Cypher semantics to the Relate CLI.

## 2026-12-11 — Deterministic Dose Unit Normalization
- **Decision**: Added deterministic unit conversion (`g` to `mg`, `c/8h` to `q8h`) in `src/audit/core/normalizer.ts` before comparing recorded doses against extracted email doses.
- **Rationale**: Prevents false-positive `H2_VALUE_DISCREPANCY` findings on equivalent notations such as `0.5 g c/8h` vs `500 mg q8h`.

## 2026-12-11 — Ambiguous Patient Linking Policy
- **Decision**: Emails matching multiple patients by surname alone are assigned `method: 'unlinked_review'` with `episode_id: null`.
- **Rationale**: Assigning an email to an arbitrary homonymous patient would fabricate clinical evidence or silence real communication gaps.

## 2026-12-11 — Persistent store as a first-class output
- **Decision**: Keep `:memory:` stores for request-scoped audits, and add `npm run export:graph` to write the demo graph to a single `.rl` file.
- **Rationale**: The hackathon asks for a Relate store judges can inspect. A file store is single-writer, so it is built offline (close connection, `checkpoint()`, `close()`) rather than shared across concurrent HTTP requests.

## 2026-12-11 — Honest labeling of the extractor and the evaluation
- **Decision**: Describe `replay` as a deterministic rule-based baseline and the held-out cohort as same-generator data.
- **Rationale**: Perfect scores on same-generator data do not measure generalization; a paraphrase check (0/8 for the baseline) is reported instead of hidden.
