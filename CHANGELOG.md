# Changelog

## 0.1.0 — 2026-12-11
- Initial release of WardGraph clinical record and email communication gap auditor.
- Added YAML configuration (`config/vocab.yaml`, `config/rules.yaml`, `config/required_fields.yaml`) and Cypher query specs (`queries/*.cypher`).
- Implemented Relate-compatible property graph engine evaluating findings H1–H7.
- Implemented FHIR R4 and Mail HTTP API endpoints (`/fhir/r4/Bundle`, `/mail/imap/messages`) alongside local file ingestion.
- Added server-side Gemini (`GEMINI_MODEL`, default `gemini-3.5-flash`) structured JSON email extraction and deterministic `replay` mode.
- Added automated invariant, equivalence, held-out cohort evaluation, and 5,000-episode scale benchmark suite.

## 0.1.1 — 2026-12-11
- Fixed `npm install` (esbuild peer conflict with Vite 8); renamed package to `wardgraph`; switched to `package-lock.json`.
- Added a persistent Relate store: `npm run export:graph` writes `data/wardgraph-demo.rl` (committed).
- `npm test` now generates `docs/eval-report.md` from real numbers and includes a paraphrase robustness check (`npm run robustness`).
- README corrected: `replay` is a rule-based baseline (not recorded LLM output), the held-out cohort is not independent, and the HTTP adapter is a loopback stand-in. Removed an unrelated planning document from `public/`.
