// Finding: H2 — Clinical record vs. email value discrepancy
// Rule kind: VALUE_DISCREPANCY
// Parameters: $comparable_kinds (list of fact kinds)

MATCH (f:Fact)-[:RECORDED_IN]->(:Ficha)
MATCH (f)-[:ABOUT]->(ep:Episode)-[:OF]->(p:Patient)
MATCH (f)-[m:MENTIONED_IN]->(e:Email)
WHERE f.kind IN $comparable_kinds
  AND m.stated_value_norm <> ''
  AND m.stated_value_norm <> f.value_norm
RETURN
  ep.id AS episode_id,
  ep.ward AS ward,
  ep.bed AS bed,
  p.id AS patient_id,
  p.name AS patient_name,
  f.id AS fact_id,
  f.value_norm AS record_value,
  m.stated_value_norm AS email_value,
  e.id AS email_id
