# Audit Queries Reference

All audit findings are defined declaratively in `/queries/*.cypher` and executed against materialized graph nodes (`Rule`, `RequiredField`, `Fact`, `Episode`, `Ficha`, `Email`, `Area`, `Task`).

| Query File | Finding Types | Rule Kind | Parameters |
| --- | --- | --- | --- |
| `queries/h1_h6_h7_expect_communication.cypher` | `H1_MISSING_ALLERGY_NOTICE`, `H6_MISSING_STOCK_REQUEST`, `H7_MISSING_AUTHORITY_APPROVAL`, plus custom rules | `EXPECT_COMMUNICATION` | `$now` (epoch ms) |
| `queries/h2_value_discrepancy.cypher` | `H2_VALUE_DISCREPANCY` | `VALUE_DISCREPANCY` | `$comparable_kinds` |
| `queries/h3_unrecorded_fact.cypher` | `H3_UNRECORDED_FACT` | `UNRECORDED_FACT` | none |
| `queries/h4_missing_required_field.cypher` | `H4_MISSING_REQUIRED_FIELD` | `MISSING_REQUIRED_FIELD` | none |
| `queries/h5_overdue_or_unassigned_task.cypher` | `H5_TASK_GAP` | `TASK_GAP` | `$now` (epoch ms) |
