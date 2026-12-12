/**
 * Core domain types for WardGraph clinical audit engine.
 * Covers configuration schemas, canonical ingestion events, graph nodes/edges,
 * LLM extraction outputs, findings, and evaluation reports.
 */

export type FactKind =
  | 'ALLERGY_NEW'
  | 'ALLERGY_KNOWN'
  | 'DOSE'
  | 'STOCK_OUT'
  | 'APPROVAL_REQUIRED'
  | 'DIAGNOSIS'
  | 'DISCHARGE_PLAN';

export type EmailKind =
  | 'ALLERGY_NOTICE'
  | 'DOSE_UPDATE'
  | 'STOCK_REQUEST'
  | 'APPROVAL_GRANTED'
  | 'CLINICAL_NOTE'
  | 'OTHER';

export type EpisodeStage =
  | 'admitted'
  | 'active_treatment'
  | 'discharge_pending'
  | 'discharged';

export type Severity = 'high' | 'medium' | 'low';

export type FindingType =
  | 'H1_MISSING_ALLERGY_NOTICE'
  | 'H2_VALUE_DISCREPANCY'
  | 'H3_UNRECORDED_FACT'
  | 'H4_MISSING_REQUIRED_FIELD'
  | 'H5_TASK_GAP'
  | 'H6_MISSING_STOCK_REQUEST'
  | 'H7_MISSING_AUTHORITY_APPROVAL'
  | string;

export interface MedicationSpec {
  code: string;
  name: string;
  synonyms: string[];
  requires_approval: boolean;
  in_stock: boolean;
}

export interface VocabConfig {
  fact_kinds: FactKind[];
  comparable_fact_kinds: FactKind[];
  email_kinds: EmailKind[];
  areas: string[];
  stages: EpisodeStage[];
  medications: MedicationSpec[];
}

export interface AuditRule {
  id: string;
  name: string;
  finding_type: FindingType;
  kind: 'EXPECT_COMMUNICATION';
  fact_kind: FactKind;
  expect_email_kind: EmailKind;
  role: 'to' | 'from';
  area: string;
  within_hours: number;
  severity: Severity;
  enabled: boolean;
}

export interface RequiredFieldSpec {
  id: string;
  fact_kind: FactKind;
  stages: EpisodeStage[];
  severity: Severity;
  enabled: boolean;
}

export interface ClinicalFactInput {
  id: string;
  kind: FactKind;
  value_raw: string;
  value_norm: string;
  medication_code?: string;
  critical: boolean;
  recorded_at: number;
}

export interface ClinicalTaskInput {
  id: string;
  title: string;
  status: 'open' | 'in_progress' | 'done';
  owner_area?: string;
  due_at: number;
}

export interface ClinicalRecordEvent {
  source: 'files' | 'api';
  patient: {
    id: string;
    name: string;
    surname: string;
  };
  episode: {
    id: string;
    ficha_id: string;
    stage: EpisodeStage;
    admitted_at: number;
    ward: string;
    bed: string;
  };
  facts: ClinicalFactInput[];
  tasks: ClinicalTaskInput[];
}

export interface EmailParticipant {
  address: string;
  area: string;
  role: 'from' | 'to';
}

export interface RawEmailEvent {
  source: 'files' | 'api';
  id: string;
  thread_id: string;
  sent_at: number;
  from: string;
  to: string[];
  subject: string;
  body: string;
  participants: EmailParticipant[];
}

export interface ExtractedEmailMention {
  fact_kind: FactKind;
  medication_name?: string;
  medication_code?: string;
  stated_value_raw: string;
  stated_value_norm: string;
  assertion: 'corroborates' | 'discrepancy' | 'new_fact';
  confidence: number;
}

export interface EmailExtractionResult {
  email_id: string;
  email_kind: EmailKind;
  patient_ref: {
    episode_id?: string;
    patient_id?: string;
    ward?: string;
    bed?: string;
    surname?: string;
  };
  mentions: ExtractedEmailMention[];
  extractor_mode: 'replay' | 'live';
  model?: string;
  prompt_hash: string;
}

export type LinkingMethod = 'episode_id' | 'patient_id' | 'ward_bed' | 'surname' | 'unlinked_review' | 'irrelevant';

export interface LinkingDecision {
  email_id: string;
  episode_id: string | null;
  method: LinkingMethod;
  confidence: number;
  candidate_episodes: string[];
  note?: string;
}

export type GraphNodeLabel =
  | 'Patient'
  | 'Episode'
  | 'Ficha'
  | 'Email'
  | 'Area'
  | 'Fact'
  | 'Medication'
  | 'Task'
  | 'Rule'
  | 'RequiredField'
  | 'Finding';

export interface GraphNode {
  id: string;
  label: GraphNodeLabel;
  props: Record<string, unknown>;
}

export type GraphEdgeType =
  | 'OF'
  | 'DOCUMENTS'
  | 'ABOUT'
  | 'RECORDED_IN'
  | 'MENTIONED_IN'
  | 'INVOLVES'
  | 'LINKED_TO'
  | 'REFERS_TO'
  | 'OWNED_BY'
  | 'ON'
  | 'EVIDENCED_BY'
  | 'RAISED_BY';

export interface GraphEdge {
  id: string;
  type: GraphEdgeType;
  from: string;
  to: string;
  props: Record<string, unknown>;
}

export interface FindingRecord {
  id: string;
  type: FindingType;
  severity: Severity;
  episode_id: string;
  patient_id: string;
  patient_name: string;
  ward: string;
  bed: string;
  rule_id: string;
  fact_id?: string;
  email_id?: string;
  task_id?: string;
  missing_area?: string;
  summary: string;
  record_value?: string;
  email_value?: string;
  detected_at: number;
}

export interface GroundTruthLabel {
  episode: string;
  type: FindingType;
  rule?: string;
  fact?: string;
  note: string;
}

export interface EvalTypeMetrics {
  type: string;
  tp: number;
  fp: number;
  fn: number;
  precision: number;
  recall: number;
}

export interface AuditRunResponse {
  dataset: 'demo' | 'dev' | 'heldout';
  adapter: 'files' | 'api';
  extractor_mode: 'replay' | 'live';
  now_ms: number;
  dataset_hash: string;
  graph_hash: string;
  counts: {
    episodes: number;
    emails: number;
    facts: number;
    nodes: number;
    edges: number;
    findings: number;
    unlinked_review: number;
  };
  rules: AuditRule[];
  required_fields: RequiredFieldSpec[];
  findings: FindingRecord[];
  episodes: Array<{
    id: string;
    patient_id: string;
    patient_name: string;
    stage: EpisodeStage;
    ward: string;
    bed: string;
    finding_count: number;
  }>;
  unlinked_emails: Array<{
    email_id: string;
    subject: string;
    from: string;
    note: string;
    candidates: string[];
  }>;
  elapsed_ms: number;
}
