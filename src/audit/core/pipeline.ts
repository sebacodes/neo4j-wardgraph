import type {
  AuditRule,
  AuditRunResponse,
  EmailExtractionResult,
  RawEmailEvent,
  RequiredFieldSpec,
  VocabConfig,
} from './types';
import {
  loadRequiredFieldsConfig,
  loadRulesConfig,
  loadVocabConfig,
} from './config_loader';
import { extractEmailsBatch, extractEmailReplay } from './extractor';
import { ingestInboundEmail } from './ingest_email';
import { linkEmailToEpisode } from './linker';
import { AuditGraph } from '../graph/engine';
import { FilesAdapter, type IngestionPort } from '../adapters/files_adapter';
import { ApiAdapter } from '../adapters/api_adapter';
import { parseInboundMail } from '../adapters/mail_inbound';

/**
 * Main audit pipeline orchestrator.
 * Core logic is strictly decoupled from ingestion adapters (Files vs HTTP API)
 * and operates solely on canonical events + YAML rules loaded as graph nodes.
 */
export interface PipelineOptions {
  dataset: 'demo' | 'dev' | 'heldout';
  adapter: 'files' | 'api';
  extractorMode: 'replay' | 'live';
  extraRules?: AuditRule[];
  apiBaseUrl?: string;
  /** Relate store path (single .rl file or directory). Defaults to ':memory:'. */
  storePath?: string;
}

export async function runAuditPipeline(opts: PipelineOptions): Promise<{
  response: AuditRunResponse;
  graph: AuditGraph;
}> {
  const start = performance.now();
  const vocab: VocabConfig = loadVocabConfig();
  const baseRules: AuditRule[] = loadRulesConfig();
  const rules: AuditRule[] = [...baseRules, ...(opts.extraRules ?? [])];
  const requiredFields: RequiredFieldSpec[] = loadRequiredFieldsConfig();

  const port: IngestionPort =
    opts.adapter === 'api'
      ? new ApiAdapter(opts.apiBaseUrl ?? 'http://127.0.0.1:3000')
      : new FilesAdapter();

  const ingested = await port.loadDataset(opts.dataset, vocab);

  // For large datasets (dev/heldout), live mode is restricted or sampled unless demo is selected
  const effectiveEmails = ingested.emails;
  let extractions: EmailExtractionResult[];
  if (opts.extractorMode === 'live' && opts.dataset !== 'demo') {
    throw new Error(
      'Live Gemini batch extraction is enabled for the Demo dataset (22 emails) or Custom Email Sandbox. Use Rule-based (offline) mode for 200+ episode cohorts.'
    );
  } else {
    extractions = await extractEmailsBatch(effectiveEmails, opts.extractorMode, vocab);
  }

  const graph = new AuditGraph(opts.storePath);
  graph.loadConfigNodes(vocab, rules, requiredFields);
  graph.ingestClinicalRecords(ingested.records);

  const unlinkedEmails: AuditRunResponse['unlinked_emails'] = [];
  const emailBatch = effectiveEmails.map((email, i) => {
    const extraction = extractions[i];
    const linking = linkEmailToEpisode(email, extraction, ingested.records);
    if (linking.method === 'unlinked_review') {
      unlinkedEmails.push({
        email_id: email.id,
        subject: email.subject,
        from: email.from,
        note: linking.note ?? 'Requires manual review',
        candidates: linking.candidate_episodes,
      });
    }
    return { email, extraction, linking };
  });

  graph.ingestEmails(emailBatch);

  const findings = graph.evaluateFindings(ingested.now_ms, vocab);
  const graphCounts = graph.getCounts();

  const findingCountByEpisode = new Map<string, number>();
  for (const f of findings) {
    findingCountByEpisode.set(
      f.episode_id,
      (findingCountByEpisode.get(f.episode_id) ?? 0) + 1
    );
  }

  const episodes = ingested.records.map((r) => ({
    id: r.episode.id,
    patient_id: r.patient.id,
    patient_name: r.patient.name,
    stage: r.episode.stage,
    ward: r.episode.ward,
    bed: r.episode.bed,
    finding_count: findingCountByEpisode.get(r.episode.id) ?? 0,
  }));

  const elapsedMs = Math.round(performance.now() - start);

  return {
    graph,
    response: {
      dataset: opts.dataset,
      adapter: opts.adapter,
      extractor_mode: opts.extractorMode,
      now_ms: ingested.now_ms,
      dataset_hash: ingested.dataset_hash,
      graph_hash: graph.computeHash(),
      counts: {
        episodes: ingested.records.length,
        emails: effectiveEmails.length,
        facts: graphCounts.facts,
        nodes: graphCounts.nodes,
        edges: graphCounts.edges,
        findings: findings.length,
        unlinked_review: unlinkedEmails.length,
      },
      rules,
      required_fields: requiredFields,
      findings,
      episodes,
      unlinked_emails: unlinkedEmails,
      elapsed_ms: elapsedMs,
    },
  };
}

/**
 * Evaluates a single ad-hoc custom email against a chosen dataset episode.
 */
export async function testCustomEmail(params: {
  dataset: 'demo' | 'dev' | 'heldout';
  fromArea: string;
  toArea: string;
  subject: string;
  body: string;
  mode: 'live' | 'replay';
  sentHoursAgo?: number;
}) {
  const vocab = loadVocabConfig();
  const rules = loadRulesConfig();
  const requiredFields = loadRequiredFieldsConfig();
  const adapter = new FilesAdapter();
  const ingested = await adapter.loadDataset(params.dataset, vocab);

  const hoursAgo =
    typeof params.sentHoursAgo === 'number' && Number.isFinite(params.sentHoursAgo)
      ? params.sentHoursAgo
      : 1;

  const syntheticEmail: RawEmailEvent = parseInboundMail(
    {
      source: 'files',
      id: `SYN-M-CUSTOM-${Date.now()}`,
      thread_id: 'THR-CUSTOM',
      fromArea: params.fromArea,
      toArea: params.toArea,
      sentHoursAgo: hoursAgo,
      subject: params.subject,
      body: params.body,
    },
    ingested.now_ms
  );

  const graph = new AuditGraph();
  graph.loadConfigNodes(vocab, rules, requiredFields);
  graph.ingestClinicalRecords(ingested.records);

  // Ingest baseline cohort emails so findings_before reflects the existing inbox state
  const baselineBatch = ingested.emails.map((email) => {
    const ext = extractEmailReplay(email, vocab);
    const link = linkEmailToEpisode(email, ext, ingested.records);
    return { email, extraction: ext, linking: link };
  });
  graph.ingestEmails(baselineBatch);

  const allFindingsBefore = graph.evaluateFindings(ingested.now_ms, vocab);

  const {
    extraction,
    linking,
    findings: allFindingsAfter,
  } = await ingestInboundEmail({
    graph,
    email: syntheticEmail,
    records: ingested.records,
    vocab,
    mode: params.mode,
    nowMs: ingested.now_ms,
  });

  const findingsBefore = linking.episode_id
    ? allFindingsBefore.filter((f) => f.episode_id === linking.episode_id)
    : [];
  const findingsAfter = linking.episode_id
    ? allFindingsAfter.filter((f) => f.episode_id === linking.episode_id)
    : [];

  return {
    extraction,
    linking,
    findings_before: findingsBefore,
    findings_after: findingsAfter,
    episode_findings: findingsAfter,
  };
}
