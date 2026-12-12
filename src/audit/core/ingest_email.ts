import { extractEmailLive, extractEmailReplay } from './extractor';
import { linkEmailToEpisode } from './linker';
import type {
  ClinicalRecordEvent,
  EmailExtractionResult,
  FindingRecord,
  LinkingDecision,
  RawEmailEvent,
  VocabConfig,
} from './types';
import type { AuditGraph } from '../graph/engine';

export interface IngestInboundEmailParams {
  graph: AuditGraph;
  email: RawEmailEvent;
  records: ClinicalRecordEvent[];
  vocab: VocabConfig;
  mode: 'live' | 'replay';
  nowMs?: number;
}

export interface IngestInboundEmailResult {
  extraction: EmailExtractionResult;
  linking: LinkingDecision;
  findings: FindingRecord[];
}

/**
 * Single canonical inbound email pipeline used by both the sandbox (/api/try-email)
 * and the production inbound webhook (/mail/inbound).
 */
export async function ingestInboundEmail(
  params: IngestInboundEmailParams
): Promise<IngestInboundEmailResult> {
  const { graph, email, records, vocab, mode, nowMs = Date.now() } = params;

  // 1. EXTRACT (extractEmailLive / extractEmailReplay)
  const extraction =
    mode === 'live'
      ? await extractEmailLive(email, vocab)
      : extractEmailReplay(email, vocab);

  // 2. LINK (linkEmailToEpisode)
  const linking = linkEmailToEpisode(email, extraction, records);

  // 3. WRITE (graph.ingestEmail)
  graph.ingestEmail(email, extraction, linking);

  // 4. AUDIT (graph.evaluateFindings)
  const findings = graph.evaluateFindings(nowMs, vocab);

  return { extraction, linking, findings };
}
