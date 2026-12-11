// Finding: H3 — Clinical fact reported in email but missing from clinical record
// Rule kind: UNRECORDED_FACT
// Parameters: none

MATCH (f:Fact)-[m:MENTIONED_IN]->(e:Email)
MATCH (f)-[:ABOUT]->(ep:Episode)-[:OF]->(p:Patient)
WHERE m.assertion = 'new_fact'
  AND NOT EXISTS { MATCH (f)-[:RECORDED_IN]->(:Ficha) }
RETURN
  ep.id AS episode_id,
  ep.ward AS ward,
  ep.bed AS bed,
  p.id AS patient_id,
  p.name AS patient_name,
  f.id AS fact_id,
  f.kind AS fact_kind,
  f.value_raw AS fact_raw,
  f.value_norm AS email_value,
  e.id AS email_id
