import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Database, type Connection } from '@relate/relate';
import type {
  AuditRule,
  ClinicalRecordEvent,
  EmailExtractionResult,
  FindingRecord,
  GraphEdge,
  GraphEdgeType,
  GraphNode,
  GraphNodeLabel,
  LinkingDecision,
  RawEmailEvent,
  RequiredFieldSpec,
  VocabConfig,
} from '../core/types';

/**
 * Embedded Relate graph database engine powered by @relate/relate (Cypher 25).
 * Materializes all clinical entities, extracted email mentions, areas, rules,
 * required fields, and detected findings inside a Relate store and evaluates
 * the declarative Cypher queries from /queries/*.cypher directly.
 */
export class AuditGraph {
  private db: Database;
  private conn: Connection;

  constructor(storePath = ':memory:') {
    this.db = Database.open(storePath);
    this.conn = this.db.connect();
    this.ensureIndexes();
  }

  private ensureIndexes(): void {
    const indexStatements = [
      'CREATE INDEX patient_id IF NOT EXISTS FOR (n:Patient) ON (n.id)',
      'CREATE INDEX episode_id IF NOT EXISTS FOR (n:Episode) ON (n.id)',
      'CREATE INDEX ficha_id IF NOT EXISTS FOR (n:Ficha) ON (n.id)',
      'CREATE INDEX fact_id IF NOT EXISTS FOR (n:Fact) ON (n.id)',
      'CREATE INDEX email_id IF NOT EXISTS FOR (n:Email) ON (n.id)',
      'CREATE INDEX area_name IF NOT EXISTS FOR (n:Area) ON (n.name)',
      'CREATE INDEX med_code IF NOT EXISTS FOR (n:Medication) ON (n.code)',
      'CREATE INDEX task_id IF NOT EXISTS FOR (n:Task) ON (n.id)',
      'CREATE INDEX rule_id IF NOT EXISTS FOR (n:Rule) ON (n.id)',
      'CREATE INDEX rf_id IF NOT EXISTS FOR (n:RequiredField) ON (n.id)',
      'CREATE INDEX finding_id IF NOT EXISTS FOR (n:Finding) ON (n.id)',
    ];
    for (const stmt of indexStatements) {
      this.conn.query(stmt);
    }
  }

  public getConnection(): Connection {
    return this.conn;
  }

  /**
   * Flushes a persistent store to disk and releases the single-writer lock so
   * the file can be reopened (by this app, the Relate CLI, or MCP).
   * Harmless for ':memory:' stores.
   */
  public close(): void {
    try {
      (this.conn as unknown as { close?: () => void }).close?.();
    } catch {
      /* connection already closed */
    }
    this.db.checkpoint();
    this.db.close();
  }

  public getCounts(): { nodes: number; edges: number; facts: number } {
    const nodeCount = Number(
      this.conn.query('MATCH (n) RETURN count(n) AS c').single().c
    );
    const edgeCount = Number(
      this.conn.query('MATCH ()-[r]->() RETURN count(r) AS c').single().c
    );
    const factCount = Number(
      this.conn.query('MATCH (f:Fact) RETURN count(f) AS c').single().c
    );
    return { nodes: nodeCount, edges: edgeCount, facts: factCount };
  }

  /**
   * Deterministic structural hash across all nodes and relationships in Relate
   * used to verify adapter equivalence and ingestion idempotency.
   */
  public computeHash(): string {
    const nodeRows = this.conn
      .query(
        'MATCH (n) RETURN labels(n)[0] AS label, properties(n) AS props'
      )
      .rows.map((r) => {
        const label = String(r.label);
        const props = r.props as Record<string, unknown>;
        const key = String(props.id ?? props.code ?? props.name ?? '');
        return `${label}:${key}:${stableStringify(props)}`;
      })
      .sort();

    const edgeRows = this.conn
      .query(
        `MATCH (a)-[r]->(b)
         RETURN
           labels(a)[0] AS a_label,
           coalesce(a.id, a.code, a.name) AS a_key,
           type(r) AS rel_type,
           properties(r) AS props,
           labels(b)[0] AS b_label,
           coalesce(b.id, b.code, b.name) AS b_key`
      )
      .rows.map(
        (r) =>
          `${String(r.a_label)}:${String(r.a_key)}|${String(r.rel_type)}|${String(r.b_label)}:${String(r.b_key)}:${stableStringify(
            (r.props as Record<string, unknown>) ?? {}
          )}`
      )
      .sort();

    return crypto
      .createHash('sha256')
      .update(nodeRows.join('\n') + '\n--\n' + edgeRows.join('\n'))
      .digest('hex')
      .slice(0, 16);
  }

  public loadConfigNodes(
    vocab: VocabConfig,
    rules: AuditRule[],
    requiredFields: RequiredFieldSpec[]
  ): void {
    this.conn.query(
      `UNWIND $areas AS areaName
       MERGE (:Area {name: areaName})`,
      { areas: vocab.areas }
    );

    this.conn.query(
      `UNWIND $meds AS m
       MERGE (med:Medication {code: m.code})
       SET med.name = m.name,
           med.requires_approval = m.requires_approval,
           med.in_stock = m.in_stock`,
      {
        meds: vocab.medications.map((m) => ({
          code: m.code,
          name: m.name,
          requires_approval: m.requires_approval,
          in_stock: m.in_stock,
        })),
      }
    );

    this.conn.query(
      `UNWIND $rules AS r
       MERGE (rn:Rule {id: r.id})
       SET rn.name = r.name,
           rn.finding_type = r.finding_type,
           rn.kind = r.kind,
           rn.fact_kind = r.fact_kind,
           rn.expect_email_kind = r.expect_email_kind,
           rn.role = r.role,
           rn.area = r.area,
           rn.within_hours = r.within_hours,
           rn.severity = r.severity,
           rn.enabled = r.enabled`,
      { rules: rules.map((r) => ({ ...r })) }
    );

    this.conn.query(
      `UNWIND $rfs AS rf
       MERGE (node:RequiredField {id: rf.id})
       SET node.fact_kind = rf.fact_kind,
           node.stages = rf.stages,
           node.severity = rf.severity,
           node.enabled = rf.enabled`,
      { rfs: requiredFields.map((rf) => ({ ...rf })) }
    );
  }

  public ingestClinicalRecord(record: ClinicalRecordEvent): void {
    this.ingestClinicalRecords([record]);
  }

  public ingestClinicalRecords(records: ClinicalRecordEvent[]): void {
    if (records.length === 0) return;

    const epRows = records.map((r) => ({
      pat_id: r.patient.id,
      pat_name: r.patient.name,
      pat_surname: r.patient.surname,
      ep_id: r.episode.id,
      ficha_id: r.episode.ficha_id,
      stage: r.episode.stage,
      admitted_at: r.episode.admitted_at,
      ward: r.episode.ward,
      bed: r.episode.bed,
    }));

    const factRows: Array<{
      id: string;
      ep_id: string;
      ficha_id: string;
      kind: string;
      value_raw: string;
      value_norm: string;
      critical: boolean;
      recorded_at: number;
      med_code: string | null;
    }> = [];

    const taskRows: Array<{
      id: string;
      ep_id: string;
      title: string;
      status: string;
      due_at: number;
      owner_area: string | null;
    }> = [];

    for (const r of records) {
      for (const f of r.facts) {
        factRows.push({
          id: f.id,
          ep_id: r.episode.id,
          ficha_id: r.episode.ficha_id,
          kind: f.kind,
          value_raw: f.value_raw,
          value_norm: f.value_norm,
          critical: f.critical,
          recorded_at: f.recorded_at,
          med_code: f.medication_code ?? null,
        });
      }
      for (const t of r.tasks) {
        taskRows.push({
          id: t.id,
          ep_id: r.episode.id,
          title: t.title,
          status: t.status,
          due_at: t.due_at,
          owner_area: t.owner_area ?? null,
        });
      }
    }

    const chunkSize = 500;
    for (let i = 0; i < epRows.length; i += chunkSize) {
      this.conn.query(
        `UNWIND $rows AS r
         MERGE (p:Patient {id: r.pat_id})
         SET p.name = r.pat_name, p.surname = r.pat_surname
         MERGE (ep:Episode {id: r.ep_id})
         SET ep.stage = r.stage,
             ep.admitted_at = r.admitted_at,
             ep.ward = r.ward,
             ep.bed = r.bed
         MERGE (fi:Ficha {id: r.ficha_id})
         SET fi.episode_id = r.ep_id
         MERGE (ep)-[:OF]->(p)
         MERGE (fi)-[:DOCUMENTS]->(ep)`,
        { rows: epRows.slice(i, i + chunkSize) }
      );
    }

    for (let i = 0; i < factRows.length; i += chunkSize) {
      const slice = factRows.slice(i, i + chunkSize);
      this.conn.query(
        `UNWIND $rows AS r
         MATCH (ep:Episode {id: r.ep_id}), (fi:Ficha {id: r.ficha_id})
         MERGE (f:Fact {id: r.id})
         SET f.kind = r.kind,
             f.value_raw = r.value_raw,
             f.value_norm = r.value_norm,
             f.critical = r.critical,
             f.recorded_at = r.recorded_at,
             f.source = 'ficha'
         MERGE (f)-[:ABOUT]->(ep)
         MERGE (f)-[:RECORDED_IN]->(fi)`,
        { rows: slice }
      );

      const withMed = slice.filter((f) => f.med_code !== null);
      if (withMed.length > 0) {
        this.conn.query(
          `UNWIND $rows AS r
           MATCH (f:Fact {id: r.id}), (m:Medication {code: r.med_code})
           MERGE (f)-[:REFERS_TO]->(m)`,
          { rows: withMed }
        );
      }
    }

    for (let i = 0; i < taskRows.length; i += chunkSize) {
      const slice = taskRows.slice(i, i + chunkSize);
      this.conn.query(
        `UNWIND $rows AS r
         MATCH (ep:Episode {id: r.ep_id})
         MERGE (t:Task {id: r.id})
         SET t.title = r.title,
             t.status = r.status,
             t.due_at = r.due_at
         MERGE (t)-[:ABOUT]->(ep)`,
        { rows: slice }
      );

      const withOwner = slice.filter((t) => t.owner_area !== null);
      if (withOwner.length > 0) {
        this.conn.query(
          `UNWIND $rows AS r
           MATCH (t:Task {id: r.id})
           MERGE (a:Area {name: r.owner_area})
           MERGE (t)-[:OWNED_BY]->(a)`,
          { rows: withOwner }
        );
      }
    }
  }

  public ingestEmail(
    email: RawEmailEvent,
    extraction: EmailExtractionResult,
    linking: LinkingDecision
  ): void {
    this.ingestEmails([{ email, extraction, linking }]);
  }

  public ingestEmails(
    items: Array<{
      email: RawEmailEvent;
      extraction: EmailExtractionResult;
      linking: LinkingDecision;
    }>
  ): void {
    if (items.length === 0) return;

    const emailRows = items.map(({ email, extraction, linking }) => ({
      id: email.id,
      thread_id: email.thread_id,
      sent_at: email.sent_at,
      kind: extraction.email_kind,
      subject: email.subject,
      from: email.from,
      to: email.to,
      body: email.body,
      linking_method: linking.method,
    }));

    const involveRows: Array<{ email_id: string; area: string; role: string }> = [];
    const linkRows: Array<{
      email_id: string;
      episode_id: string;
      method: string;
      confidence: number;
    }> = [];
    const mentionCandidates: Array<{
      email_id: string;
      episode_id: string;
      sent_at: number;
      idx: number;
      fact_kind: string;
      medication_code: string | null;
      stated_value_raw: string;
      stated_value_norm: string;
      assertion: string;
      confidence: number;
    }> = [];

    for (const { email, extraction, linking } of items) {
      for (const p of email.participants) {
        involveRows.push({ email_id: email.id, area: p.area, role: p.role });
      }
      if (linking.episode_id) {
        linkRows.push({
          email_id: email.id,
          episode_id: linking.episode_id,
          method: linking.method,
          confidence: linking.confidence,
        });
        extraction.mentions.forEach((m, idx) => {
          mentionCandidates.push({
            email_id: email.id,
            episode_id: linking.episode_id!,
            sent_at: email.sent_at,
            idx,
            fact_kind: m.fact_kind,
            medication_code: m.medication_code ?? null,
            stated_value_raw: m.stated_value_raw,
            stated_value_norm: m.stated_value_norm,
            assertion: m.assertion,
            confidence: m.confidence,
          });
        });
      }
    }

    const chunkSize = 500;
    for (let i = 0; i < emailRows.length; i += chunkSize) {
      this.conn.query(
        `UNWIND $rows AS r
         MERGE (e:Email {id: r.id})
         SET e.thread_id = r.thread_id,
             e.sent_at = r.sent_at,
             e.kind = r.kind,
             e.subject = r.subject,
             e.from = r.from,
             e.to = r.to,
             e.body = r.body,
             e.linking_method = r.linking_method`,
        { rows: emailRows.slice(i, i + chunkSize) }
      );
    }

    for (let i = 0; i < involveRows.length; i += chunkSize) {
      this.conn.query(
        `UNWIND $rows AS r
         MATCH (e:Email {id: r.email_id})
         MERGE (a:Area {name: r.area})
         MERGE (e)-[:INVOLVES {role: r.role}]->(a)`,
        { rows: involveRows.slice(i, i + chunkSize) }
      );
    }

    for (let i = 0; i < linkRows.length; i += chunkSize) {
      this.conn.query(
        `UNWIND $rows AS r
         MATCH (e:Email {id: r.email_id}), (ep:Episode {id: r.episode_id})
         MERGE (e)-[l:LINKED_TO]->(ep)
         SET l.method = r.method, l.confidence = r.confidence`,
        { rows: linkRows.slice(i, i + chunkSize) }
      );
    }

    if (mentionCandidates.length > 0) {
      // Load facts for the referenced episodes once from Relate to bind mentions accurately
      const episodeIds = Array.from(
        new Set(mentionCandidates.map((m) => m.episode_id))
      );
      const episodeFactsMap = new Map<
        string,
        Array<{ id: string; kind: string; value_raw: string; value_norm: string }>
      >();

      for (let i = 0; i < episodeIds.length; i += chunkSize) {
        const rows = this.conn.query(
          `UNWIND $epIds AS epId
           MATCH (f:Fact)-[:ABOUT]->(ep:Episode {id: epId})
           RETURN epId AS ep_id, f.id AS id, f.kind AS kind, f.value_raw AS value_raw, f.value_norm AS value_norm`,
          { epIds: episodeIds.slice(i, i + chunkSize) }
        ).rows;
        for (const row of rows) {
          const epId = String(row.ep_id);
          const list = episodeFactsMap.get(epId) ?? [];
          list.push({
            id: String(row.id),
            kind: String(row.kind),
            value_raw: String(row.value_raw ?? ''),
            value_norm: String(row.value_norm ?? ''),
          });
          episodeFactsMap.set(epId, list);
        }
      }

      const existingMentionRows: Array<{
        fact_id: string;
        email_id: string;
        stated_value_norm: string;
        stated_value_raw: string;
        assertion: string;
        confidence: number;
      }> = [];

      const newFactRows: Array<{
        id: string;
        ep_id: string;
        email_id: string;
        kind: string;
        value_raw: string;
        value_norm: string;
        critical: boolean;
        recorded_at: number;
        med_code: string | null;
        confidence: number;
      }> = [];

      for (const m of mentionCandidates) {
        const epFacts = episodeFactsMap.get(m.episode_id) ?? [];
        const matched = findMatchingEpisodeFact(
          epFacts,
          m.fact_kind,
          m.medication_code ?? undefined,
          m.stated_value_norm
        );

        if (matched) {
          existingMentionRows.push({
            fact_id: matched.id,
            email_id: m.email_id,
            stated_value_norm: m.stated_value_norm,
            stated_value_raw: m.stated_value_raw,
            assertion: m.assertion,
            confidence: m.confidence,
          });
        } else {
          newFactRows.push({
            id: `EMAIL-${m.email_id}-${m.idx}`,
            ep_id: m.episode_id,
            email_id: m.email_id,
            kind: m.fact_kind,
            value_raw: m.stated_value_raw,
            value_norm: m.stated_value_norm,
            critical: m.fact_kind === 'ALLERGY_NEW' || m.fact_kind === 'DOSE',
            recorded_at: m.sent_at,
            med_code: m.medication_code,
            confidence: m.confidence,
          });
        }
      }

      for (let i = 0; i < existingMentionRows.length; i += chunkSize) {
        this.conn.query(
          `UNWIND $rows AS r
           MATCH (f:Fact {id: r.fact_id}), (e:Email {id: r.email_id})
           MERGE (f)-[m:MENTIONED_IN]->(e)
           SET m.stated_value_norm = r.stated_value_norm,
               m.stated_value_raw = r.stated_value_raw,
               m.assertion = r.assertion,
               m.confidence = r.confidence`,
          { rows: existingMentionRows.slice(i, i + chunkSize) }
        );
      }

      for (let i = 0; i < newFactRows.length; i += chunkSize) {
        const slice = newFactRows.slice(i, i + chunkSize);
        this.conn.query(
          `UNWIND $rows AS r
           MATCH (ep:Episode {id: r.ep_id}), (e:Email {id: r.email_id})
           MERGE (f:Fact {id: r.id})
           SET f.kind = r.kind,
               f.value_raw = r.value_raw,
               f.value_norm = r.value_norm,
               f.critical = r.critical,
               f.recorded_at = r.recorded_at,
               f.source = 'email'
           MERGE (f)-[:ABOUT]->(ep)
           MERGE (f)-[m:MENTIONED_IN]->(e)
           SET m.stated_value_norm = r.value_norm,
               m.stated_value_raw = r.value_raw,
               m.assertion = 'new_fact',
               m.confidence = r.confidence`,
          { rows: slice }
        );

        const withMed = slice.filter((r) => r.med_code !== null);
        if (withMed.length > 0) {
          this.conn.query(
            `UNWIND $rows AS r
             MATCH (f:Fact {id: r.id}), (m:Medication {code: r.med_code})
             MERGE (f)-[:REFERS_TO]->(m)`,
            { rows: withMed }
          );
        }
      }
    }
  }

  /**
   * Executes the 5 declarative Cypher queries from /queries/*.cypher inside Relate
   * and persists Finding nodes + evidence relationships back into the graph.
   */
  public evaluateFindings(nowMs: number, vocab: VocabConfig): FindingRecord[] {
    this.conn.query('MATCH (fn:Finding) DETACH DELETE fn');
    const findings: FindingRecord[] = [];
    const persistRows: Array<{
      id: string;
      type: string;
      severity: string;
      summary: string;
      detected_at: number;
      episode_id: string;
      fact_id: string | null;
      email_id: string | null;
      task_id: string | null;
      rule_id: string | null;
      rf_id: string | null;
    }> = [];

    // 1. H1, H6, H7 + any user-added EXPECT_COMMUNICATION rules
    const q1 = loadCypherQuery('h1_h6_h7_expect_communication.cypher');
    const r1 = this.conn.query(q1, { now: nowMs }).rows;
    for (const row of r1) {
      const epId = String(row.episode_id);
      const factId = String(row.fact_id);
      const ruleId = String(row.rule_id);
      const id = `Finding:${ruleId}:${epId}:${factId}`;
      const summary = `${String(row.rule_name)}: "${String(row.fact_raw)}" lacks ${String(row.expect_email_kind)} (${String(row.role)} ${String(row.missing_area)}) within ${Number(row.within_hours)}h`;

      findings.push({
        id,
        type: String(row.finding_type),
        severity: String(row.severity) as FindingRecord['severity'],
        episode_id: epId,
        patient_id: String(row.patient_id),
        patient_name: String(row.patient_name),
        ward: String(row.ward),
        bed: String(row.bed),
        rule_id: ruleId,
        fact_id: factId,
        missing_area: String(row.missing_area),
        summary,
        record_value: String(row.fact_norm),
        detected_at: nowMs,
      });

      persistRows.push({
        id,
        type: String(row.finding_type),
        severity: String(row.severity),
        summary,
        detected_at: nowMs,
        episode_id: epId,
        fact_id: factId,
        email_id: null,
        task_id: null,
        rule_id: ruleId,
        rf_id: null,
      });
    }

    // 2. H2 Value Discrepancy
    const q2 = loadCypherQuery('h2_value_discrepancy.cypher');
    const r2 = this.conn.query(q2, {
      comparable_kinds: vocab.comparable_fact_kinds,
    }).rows;
    for (const row of r2) {
      const epId = String(row.episode_id);
      const factId = String(row.fact_id);
      const emailId = String(row.email_id);
      const id = `Finding:H2:${epId}:${factId}:${emailId}`;
      const recordValue = String(row.record_value);
      const emailValue = String(row.email_value);
      const summary = `Record states "${recordValue}" while email states "${emailValue}"`;

      findings.push({
        id,
        type: 'H2_VALUE_DISCREPANCY',
        severity: 'high',
        episode_id: epId,
        patient_id: String(row.patient_id),
        patient_name: String(row.patient_name),
        ward: String(row.ward),
        bed: String(row.bed),
        rule_id: 'H2_VALUE_DISCREPANCY',
        fact_id: factId,
        email_id: emailId,
        summary,
        record_value: recordValue,
        email_value: emailValue,
        detected_at: nowMs,
      });

      persistRows.push({
        id,
        type: 'H2_VALUE_DISCREPANCY',
        severity: 'high',
        summary,
        detected_at: nowMs,
        episode_id: epId,
        fact_id: factId,
        email_id: emailId,
        task_id: null,
        rule_id: null,
        rf_id: null,
      });
    }

    // 3. H3 Unrecorded Fact
    const q3 = loadCypherQuery('h3_unrecorded_fact.cypher');
    const r3 = this.conn.query(q3).rows;
    for (const row of r3) {
      const epId = String(row.episode_id);
      const factId = String(row.fact_id);
      const emailId = String(row.email_id);
      const id = `Finding:H3:${epId}:${factId}`;
      const summary = `Email reports ${String(row.fact_kind)} ("${String(row.fact_raw)}") absent from clinical record`;

      findings.push({
        id,
        type: 'H3_UNRECORDED_FACT',
        severity: 'high',
        episode_id: epId,
        patient_id: String(row.patient_id),
        patient_name: String(row.patient_name),
        ward: String(row.ward),
        bed: String(row.bed),
        rule_id: 'H3_UNRECORDED_FACT',
        fact_id: factId,
        email_id: emailId,
        summary,
        email_value: String(row.email_value),
        detected_at: nowMs,
      });

      persistRows.push({
        id,
        type: 'H3_UNRECORDED_FACT',
        severity: 'high',
        summary,
        detected_at: nowMs,
        episode_id: epId,
        fact_id: factId,
        email_id: emailId,
        task_id: null,
        rule_id: null,
        rf_id: null,
      });
    }

    // 4. H4 Missing Required Field
    const q4 = loadCypherQuery('h4_missing_required_field.cypher');
    const r4 = this.conn.query(q4).rows;
    for (const row of r4) {
      const epId = String(row.episode_id);
      const rfId = String(row.rf_id);
      const id = `Finding:H4:${rfId}:${epId}`;
      const summary = `Required field ${String(row.missing_field)} is empty for stage "${String(row.stage)}"`;

      findings.push({
        id,
        type: 'H4_MISSING_REQUIRED_FIELD',
        severity: String(row.severity) as FindingRecord['severity'],
        episode_id: epId,
        patient_id: String(row.patient_id),
        patient_name: String(row.patient_name),
        ward: String(row.ward),
        bed: String(row.bed),
        rule_id: rfId,
        summary,
        detected_at: nowMs,
      });

      persistRows.push({
        id,
        type: 'H4_MISSING_REQUIRED_FIELD',
        severity: String(row.severity),
        summary,
        detected_at: nowMs,
        episode_id: epId,
        fact_id: null,
        email_id: null,
        task_id: null,
        rule_id: null,
        rf_id: rfId,
      });
    }

    // 5. H5 Overdue or Unassigned Task
    const q5 = loadCypherQuery('h5_overdue_or_unassigned_task.cypher');
    const r5 = this.conn.query(q5, { now: nowMs }).rows;
    for (const row of r5) {
      const epId = String(row.episode_id);
      const taskId = String(row.task_id);
      const id = `Finding:H5:${epId}:${taskId}`;
      const reason = row.has_owner ? 'overdue' : 'unassigned';
      const summary = `Task "${String(row.task_title)}" is ${reason}`;

      findings.push({
        id,
        type: 'H5_TASK_GAP',
        severity: 'medium',
        episode_id: epId,
        patient_id: String(row.patient_id),
        patient_name: String(row.patient_name),
        ward: String(row.ward),
        bed: String(row.bed),
        rule_id: 'H5_TASK_GAP',
        task_id: taskId,
        summary,
        detected_at: nowMs,
      });

      persistRows.push({
        id,
        type: 'H5_TASK_GAP',
        severity: 'medium',
        summary,
        detected_at: nowMs,
        episode_id: epId,
        fact_id: null,
        email_id: null,
        task_id: taskId,
        rule_id: null,
        rf_id: null,
      });
    }

    // Materialize Finding nodes and evidence relationships back into Relate
    if (persistRows.length > 0) {
      const chunkSize = 500;
      for (let i = 0; i < persistRows.length; i += chunkSize) {
        const slice = persistRows.slice(i, i + chunkSize);
        this.conn.query(
          `UNWIND $rows AS r
           MATCH (ep:Episode {id: r.episode_id}), (fi:Ficha {episode_id: r.episode_id})
           MERGE (fn:Finding {id: r.id})
           SET fn.type = r.type,
               fn.severity = r.severity,
               fn.summary = r.summary,
               fn.status = 'open',
               fn.detected_at = r.detected_at
           MERGE (fn)-[:EVIDENCED_BY]->(fi)`,
          { rows: slice }
        );

        const withFact = slice.filter((r) => r.fact_id !== null);
        if (withFact.length > 0) {
          this.conn.query(
            `UNWIND $rows AS r
             MATCH (fn:Finding {id: r.id}), (f:Fact {id: r.fact_id})
             MERGE (fn)-[:ON]->(f)`,
            { rows: withFact }
          );
        }

        const withTask = slice.filter((r) => r.task_id !== null);
        if (withTask.length > 0) {
          this.conn.query(
            `UNWIND $rows AS r
             MATCH (fn:Finding {id: r.id}), (t:Task {id: r.task_id})
             MERGE (fn)-[:ON]->(t)`,
            { rows: withTask }
          );
        }

        const episodeTarget = slice.filter(
          (r) => r.fact_id === null && r.task_id === null
        );
        if (episodeTarget.length > 0) {
          this.conn.query(
            `UNWIND $rows AS r
             MATCH (fn:Finding {id: r.id}), (ep:Episode {id: r.episode_id})
             MERGE (fn)-[:ON]->(ep)`,
            { rows: episodeTarget }
          );
        }

        const withEmail = slice.filter((r) => r.email_id !== null);
        if (withEmail.length > 0) {
          this.conn.query(
            `UNWIND $rows AS r
             MATCH (fn:Finding {id: r.id}), (e:Email {id: r.email_id})
             MERGE (fn)-[:EVIDENCED_BY]->(e)`,
            { rows: withEmail }
          );
        }

        const withRule = slice.filter((r) => r.rule_id !== null);
        if (withRule.length > 0) {
          this.conn.query(
            `UNWIND $rows AS r
             MATCH (fn:Finding {id: r.id}), (ru:Rule {id: r.rule_id})
             MERGE (fn)-[:RAISED_BY]->(ru)`,
            { rows: withRule }
          );
        }

        const withRf = slice.filter((r) => r.rf_id !== null);
        if (withRf.length > 0) {
          this.conn.query(
            `UNWIND $rows AS r
             MATCH (fn:Finding {id: r.id}), (rf:RequiredField {id: r.rf_id})
             MERGE (fn)-[:RAISED_BY]->(rf)`,
            { rows: withRf }
          );
        }
      }
    }

    return findings.sort((a, b) => {
      const sevOrder = { high: 0, medium: 1, low: 2 };
      if (sevOrder[a.severity] !== sevOrder[b.severity]) {
        return sevOrder[a.severity] - sevOrder[b.severity];
      }
      return a.episode_id.localeCompare(b.episode_id);
    });
  }

  /**
   * Queries Relate via Cypher to extract the full connected subgraph for a given episode
   * (Patient, Episode, Ficha, Facts, Medications, Tasks, Emails, Areas, Rules, Findings).
   */
  public getEpisodeSubgraph(episodeId: string): {
    nodes: GraphNode[];
    edges: GraphEdge[];
  } {
    const nodeMap = new Map<string, GraphNode>();
    const edgeMap = new Map<string, GraphEdge>();

    const addRelateNode = (n: unknown): string | null => {
      if (!n || typeof n !== 'object') return null;
      const obj = n as {
        labels?: string[];
        properties?: Record<string, unknown>;
        elementId?: string;
      };
      const label = (obj.labels?.[0] ?? 'Ficha') as GraphNodeLabel;
      const props = obj.properties ?? {};
      const key = String(props.id ?? props.code ?? props.name ?? obj.elementId ?? '');
      const id = `${label}:${key}`;
      if (!nodeMap.has(id)) {
        nodeMap.set(id, { id, label, props });
      }
      return id;
    };

    const addRelateEdge = (
      relType: string,
      fromId: string | null,
      toId: string | null,
      props: Record<string, unknown> = {}
    ) => {
      if (!fromId || !toId) return;
      const id = `${fromId}|${relType}|${toId}`;
      if (!edgeMap.has(id)) {
        edgeMap.set(id, {
          id,
          type: relType as GraphEdgeType,
          from: fromId,
          to: toId,
          props,
        });
      }
    };

    // 1. Episode, Patient, Ficha
    const baseRows = this.conn.query(
      `MATCH (ep:Episode {id: $epId})-[r:OF]->(p:Patient)
       OPTIONAL MATCH (fi:Ficha)-[:DOCUMENTS]->(ep)
       RETURN ep, r, p, fi`,
      { epId: episodeId }
    ).rows;

    for (const row of baseRows) {
      const epId = addRelateNode(row.ep);
      const pId = addRelateNode(row.p);
      addRelateEdge('OF', epId, pId);
      if (row.fi) {
        const fiId = addRelateNode(row.fi);
        addRelateEdge('DOCUMENTS', fiId, epId);
      }
    }

    // 2. Facts, Medications, Ficha link, and Emails
    const factRows = this.conn.query(
      `MATCH (f:Fact)-[a:ABOUT]->(ep:Episode {id: $epId})
       OPTIONAL MATCH (f)-[ri:RECORDED_IN]->(fi:Ficha)
       OPTIONAL MATCH (f)-[rf:REFERS_TO]->(m:Medication)
       OPTIONAL MATCH (f)-[mi:MENTIONED_IN]->(e:Email)
       RETURN f, ep, fi, m, e, properties(mi) AS mi_props`,
      { epId: episodeId }
    ).rows;

    for (const row of factRows) {
      const fId = addRelateNode(row.f);
      const epId = addRelateNode(row.ep);
      addRelateEdge('ABOUT', fId, epId);
      if (row.fi) {
        const fiId = addRelateNode(row.fi);
        addRelateEdge('RECORDED_IN', fId, fiId);
      }
      if (row.m) {
        const mId = addRelateNode(row.m);
        addRelateEdge('REFERS_TO', fId, mId);
      }
      if (row.e) {
        const eId = addRelateNode(row.e);
        addRelateEdge(
          'MENTIONED_IN',
          fId,
          eId,
          (row.mi_props as Record<string, unknown>) ?? {}
        );
      }
    }

    // 3. Linked Emails & Areas
    const emailRows = this.conn.query(
      `MATCH (e:Email)-[l:LINKED_TO]->(ep:Episode {id: $epId})
       OPTIONAL MATCH (e)-[inv:INVOLVES]->(ar:Area)
       RETURN e, ep, ar, properties(l) AS l_props, properties(inv) AS inv_props`,
      { epId: episodeId }
    ).rows;

    for (const row of emailRows) {
      const eId = addRelateNode(row.e);
      const epId = addRelateNode(row.ep);
      addRelateEdge(
        'LINKED_TO',
        eId,
        epId,
        (row.l_props as Record<string, unknown>) ?? {}
      );
      if (row.ar) {
        const arId = addRelateNode(row.ar);
        addRelateEdge(
          'INVOLVES',
          eId,
          arId,
          (row.inv_props as Record<string, unknown>) ?? {}
        );
      }
    }

    // 4. Tasks & Owners
    const taskRows = this.conn.query(
      `MATCH (t:Task)-[:ABOUT]->(ep:Episode {id: $epId})
       OPTIONAL MATCH (t)-[:OWNED_BY]->(ar:Area)
       RETURN t, ep, ar`,
      { epId: episodeId }
    ).rows;

    for (const row of taskRows) {
      const tId = addRelateNode(row.t);
      const epId = addRelateNode(row.ep);
      addRelateEdge('ABOUT', tId, epId);
      if (row.ar) {
        const arId = addRelateNode(row.ar);
        addRelateEdge('OWNED_BY', tId, arId);
      }
    }

    // 5. Findings connected via Ficha, Facts, Tasks, or Episode
    const findingRows = this.conn.query(
      `MATCH (fn:Finding)-[:EVIDENCED_BY]->(fi:Ficha {episode_id: $epId})
       OPTIONAL MATCH (fn)-[:ON]->(target)
       OPTIONAL MATCH (fn)-[:RAISED_BY]->(ruleNode)
       OPTIONAL MATCH (fn)-[:EVIDENCED_BY]->(ev)
       RETURN fn, target, ruleNode, ev`,
      { epId: episodeId }
    ).rows;

    for (const row of findingRows) {
      const fnId = addRelateNode(row.fn);
      if (row.target) {
        const tId = addRelateNode(row.target);
        addRelateEdge('ON', fnId, tId);
      }
      if (row.ruleNode) {
        const rId = addRelateNode(row.ruleNode);
        addRelateEdge('RAISED_BY', fnId, rId);
      }
      if (row.ev) {
        const evId = addRelateNode(row.ev);
        addRelateEdge('EVIDENCED_BY', fnId, evId);
      }
    }

    return {
      nodes: Array.from(nodeMap.values()),
      edges: Array.from(edgeMap.values()),
    };
  }
}

function loadCypherQuery(filename: string): string {
  const filePath = path.join(process.cwd(), 'queries', filename);
  const raw = fs.readFileSync(filePath, 'utf8');
  return raw
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('//'))
    .join('\n')
    .trim();
}

function findMatchingEpisodeFact(
  facts: Array<{ id: string; kind: string; value_raw: string; value_norm: string }>,
  factKind: string,
  medicationCode: string | undefined,
  statedValueNorm: string
) {
  const sameKind = facts.filter((f) => f.kind === factKind);
  if (sameKind.length === 0) return undefined;

  if (medicationCode) {
    const byMed = sameKind.find(
      (f) =>
        f.value_norm.toLowerCase().includes(medicationCode.toLowerCase()) ||
        f.value_raw.toLowerCase().includes(medicationCode.toLowerCase())
    );
    if (byMed) return byMed;
  }

  const firstToken = statedValueNorm.split(/\s+/)[0]?.toLowerCase();
  if (firstToken) {
    const byToken = sameKind.find((f) =>
      f.value_norm.toLowerCase().startsWith(firstToken)
    );
    if (byToken) return byToken;
  }

  return sameKind[0];
}

function stableStringify(obj: Record<string, unknown>): string {
  const keys = Object.keys(obj).sort();
  return JSON.stringify(obj, keys);
}
