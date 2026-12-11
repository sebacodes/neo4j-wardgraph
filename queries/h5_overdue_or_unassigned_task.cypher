// Finding: H5 — Open operational task without owner or past due deadline
// Rule kind: TASK_GAP
// Parameters: $now (epoch ms)

MATCH (t:Task)-[:ABOUT]->(ep:Episode)-[:OF]->(p:Patient)
WHERE t.status <> 'done'
  AND (NOT EXISTS { MATCH (t)-[:OWNED_BY]->() } OR t.due_at < $now)
RETURN
  t.id AS task_id,
  t.title AS task_title,
  t.due_at AS due_at,
  EXISTS { MATCH (t)-[:OWNED_BY]->() } AS has_owner,
  ep.id AS episode_id,
  ep.ward AS ward,
  ep.bed AS bed,
  p.id AS patient_id,
  p.name AS patient_name
