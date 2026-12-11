// Finding: H4 — Required clinical field missing for current episode stage
// Rule kind: MISSING_REQUIRED_FIELD
// Parameters: none

MATCH (ep:Episode)-[:OF]->(p:Patient), (rf:RequiredField {enabled: true})
WHERE ep.stage IN rf.stages
  AND NOT EXISTS {
    MATCH (ep)<-[:ABOUT]-(f:Fact {kind: rf.fact_kind})-[:RECORDED_IN]->(:Ficha)
    WHERE f.value_norm IS NOT NULL AND f.value_norm <> ''
  }
RETURN
  rf.id AS rf_id,
  rf.fact_kind AS missing_field,
  rf.severity AS severity,
  ep.id AS episode_id,
  ep.stage AS stage,
  ep.ward AS ward,
  ep.bed AS bed,
  p.id AS patient_id,
  p.name AS patient_name
