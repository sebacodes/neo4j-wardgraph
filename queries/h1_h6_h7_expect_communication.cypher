// Finding: H1, H6, H7 — Missing expected inter-area communication within rule window
// Rule kind: EXPECT_COMMUNICATION
// Parameters: $now (epoch ms)

MATCH (r:Rule {kind: 'EXPECT_COMMUNICATION', enabled: true})
MATCH (f:Fact {kind: r.fact_kind})-[:RECORDED_IN]->(:Ficha)
MATCH (f)-[:ABOUT]->(ep:Episode)-[:OF]->(p:Patient)
WHERE f.recorded_at + r.within_hours * 3600000 <= $now
  AND NOT EXISTS {
    MATCH (f)-[:MENTIONED_IN]->(e:Email)-[:INVOLVES {role: r.role}]->(:Area {name: r.area})
    WHERE e.kind = r.expect_email_kind
      AND e.sent_at >= f.recorded_at
      AND e.sent_at <= f.recorded_at + r.within_hours * 3600000
  }
RETURN
  r.id AS rule_id,
  r.name AS rule_name,
  r.finding_type AS finding_type,
  r.severity AS severity,
  r.expect_email_kind AS expect_email_kind,
  r.role AS role,
  r.area AS missing_area,
  r.within_hours AS within_hours,
  ep.id AS episode_id,
  ep.ward AS ward,
  ep.bed AS bed,
  p.id AS patient_id,
  p.name AS patient_name,
  f.id AS fact_id,
  f.value_raw AS fact_raw,
  f.value_norm AS fact_norm
