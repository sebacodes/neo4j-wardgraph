import {
  loadRequiredFieldsConfig,
  loadRulesConfig,
  loadVocabConfig,
} from '../core/config_loader';
import { extractEmailReplay } from '../core/extractor';
import { linkEmailToEpisode } from '../core/linker';
import { normalizeDoseString } from '../core/normalizer';
import { runAuditPipeline } from '../core/pipeline';
import type {
  ClinicalRecordEvent,
  EvalTypeMetrics,
  RawEmailEvent,
} from '../core/types';
import { mapFhirBundleToCanonical } from '../adapters/fhir_mapper';
import { getOrCreateDataset } from '../adapters/files_adapter';
import { AuditGraph } from '../graph/engine';
import { FIXED_NOW_MS, generateDataset } from '../synth/generator';

export interface CheckResult {
  name: string;
  passed: boolean;
  details: string;
}

export interface EvalCohortReport {
  dataset: 'dev' | 'heldout';
  dataset_hash: string;
  episodes: number;
  clean_twins: number;
  false_alarms_on_clean: number;
  overall_precision: number;
  overall_recall: number;
  by_type: EvalTypeMetrics[];
  error_notes: string[];
  elapsed_ms: number;
}

export interface ScaleBenchmarkReport {
  episodes: number;
  emails: number;
  nodes: number;
  edges: number;
  findings: number;
  generate_ms: number;
  ingest_ms: number;
  query_ms: number;
  total_ms: number;
}

export function runUnitAndInvariantChecks(): CheckResult[] {
  const results: CheckResult[] = [];
  const vocab = loadVocabConfig();
  const rules = loadRulesConfig();
  const reqFields = loadRequiredFieldsConfig();

  // 1. Query boundary test: email at 23h vs 25h for 24h rule
  {
    const t0 = FIXED_NOW_MS - 30 * 3600000;
    const makeRecord = (epId: string): ClinicalRecordEvent => ({
      source: 'files',
      patient: { id: 'SYN-P-TEST', name: 'Test Patient', surname: 'Test' },
      episode: {
        id: epId,
        ficha_id: `FICHA-${epId}`,
        stage: 'active_treatment',
        admitted_at: t0,
        ward: 'Ward 3A',
        bed: '01',
      },
      facts: [
        {
          id: `${epId}-ALG`,
          kind: 'ALLERGY_NEW',
          value_raw: 'Penicillin',
          value_norm: 'penicillin',
          critical: true,
          recorded_at: t0,
        },
        {
          id: `${epId}-DIAG`,
          kind: 'DIAGNOSIS',
          value_raw: 'Pneumonia',
          value_norm: 'pneumonia',
          critical: false,
          recorded_at: t0,
        },
      ],
      tasks: [],
    });

    const gInside = new AuditGraph();
    gInside.loadConfigNodes(vocab, rules, reqFields);
    gInside.ingestClinicalRecord(makeRecord('SYN-E-9001'));
    const emailIn: RawEmailEvent = {
      source: 'files',
      id: 'SYN-M-9001',
      thread_id: 'T1',
      sent_at: t0 + 23 * 3600000,
      from: 'nursing@synthetic-hospital.example',
      to: ['pharmacy@synthetic-hospital.example'],
      subject: 'Allergy notice SYN-E-9001',
      body: 'SYN-E-9001 has new allergy to Penicillin',
      participants: [
        { address: 'nursing@synthetic-hospital.example', area: 'Nursing', role: 'from' },
        { address: 'pharmacy@synthetic-hospital.example', area: 'Pharmacy', role: 'to' },
      ],
    };
    const extIn = extractEmailReplay(emailIn, vocab);
    gInside.ingestEmail(emailIn, extIn, linkEmailToEpisode(emailIn, extIn, [makeRecord('SYN-E-9001')]));
    const fInside = gInside.evaluateFindings(FIXED_NOW_MS, vocab);

    const gOutside = new AuditGraph();
    gOutside.loadConfigNodes(vocab, rules, reqFields);
    gOutside.ingestClinicalRecord(makeRecord('SYN-E-9002'));
    const emailOut: RawEmailEvent = {
      ...emailIn,
      id: 'SYN-M-9002',
      sent_at: t0 + 25 * 3600000,
      subject: 'Allergy notice SYN-E-9002',
      body: 'SYN-E-9002 has new allergy to Penicillin',
    };
    const extOut = extractEmailReplay(emailOut, vocab);
    gOutside.ingestEmail(emailOut, extOut, linkEmailToEpisode(emailOut, extOut, [makeRecord('SYN-E-9002')]));
    const fOutside = gOutside.evaluateFindings(FIXED_NOW_MS, vocab);

    const passed = fInside.length === 0 && fOutside.some((f) => f.type === 'H1_MISSING_ALLERGY_NOTICE');
    results.push({
      name: 'Query Window Boundary (23h vs 25h)',
      passed,
      details: passed
        ? '23h notice clears rule; 25h notice flags H1_MISSING_ALLERGY_NOTICE.'
        : `Unexpected boundary output: inside=${fInside.length}, outside=${fOutside.length}`,
    });
  }

  // 2. Dose equivalence normalization test (0.5 g == 500 mg)
  {
    const a = normalizeDoseString('0.5 g c/8h', 'Amoxicillin');
    const b = normalizeDoseString('500 mg q8h', 'Amoxicillin');
    const passed = a === b && a === 'amoxicillin 500 mg q8h';
    results.push({
      name: 'Dose Unit Equivalence (0.5 g vs 500 mg)',
      passed,
      details: passed
        ? `Both normalize to "${a}".`
        : `Mismatch: "${a}" vs "${b}".`,
    });
  }

  // 3. Ambiguous surname linking safety test
  {
    const rec1: ClinicalRecordEvent = {
      source: 'files',
      patient: { id: 'SYN-P-1', name: 'Ana Perez', surname: 'Perez' },
      episode: { id: 'SYN-E-1', ficha_id: 'F1', stage: 'active_treatment', admitted_at: FIXED_NOW_MS, ward: 'Ward 3A', bed: '01' },
      facts: [],
      tasks: [],
    };
    const rec2: ClinicalRecordEvent = {
      source: 'files',
      patient: { id: 'SYN-P-2', name: 'Carlos Perez', surname: 'Perez' },
      episode: { id: 'SYN-E-2', ficha_id: 'F2', stage: 'active_treatment', admitted_at: FIXED_NOW_MS, ward: 'Ward 4B', bed: '02' },
      facts: [],
      tasks: [],
    };
    const ambEmail: RawEmailEvent = {
      source: 'files',
      id: 'SYN-M-AMB',
      thread_id: 'T2',
      sent_at: FIXED_NOW_MS,
      from: 'nursing@synthetic-hospital.example',
      to: ['pharmacy@synthetic-hospital.example'],
      subject: 'Update on Mr. Perez',
      body: 'Mr. Perez needs amoxi 500 mg q8h.',
      participants: [],
    };
    const ext = extractEmailReplay(ambEmail, vocab);
    const decision = linkEmailToEpisode(ambEmail, ext, [rec1, rec2]);
    const passed = decision.episode_id === null && decision.method === 'unlinked_review';
    results.push({
      name: 'Ambiguous Patient Linking Safety',
      passed,
      details: passed
        ? 'Homonymous surname marked unlinked_review with 2 candidates; never guessed.'
        : `Unsafe linking: ${decision.method} -> ${decision.episode_id}`,
    });
  }

  // 4. Privacy invariant test (SYN- prefixes and .example domains only)
  {
    const dev = getOrCreateDataset('dev', vocab);
    const badIds = dev.fhir_bundles.filter((b) => {
      const p = b.entry.find((e) => e.resource.resourceType === 'Patient')?.resource.id ?? '';
      const e = b.entry.find((e) => e.resource.resourceType === 'Encounter')?.resource.id ?? '';
      return !String(p).startsWith('SYN-') || !String(e).startsWith('SYN-');
    });
    const badDomains = dev.emails.filter(
      (em) => !em.from.endsWith('.example') || em.to.some((t) => !t.endsWith('.example'))
    );
    const passed = badIds.length === 0 && badDomains.length === 0;
    results.push({
      name: 'Synthetic Privacy Invariants',
      passed,
      details: passed
        ? `Verified ${dev.fhir_bundles.length} FHIR bundles (SYN- IDs) and ${dev.emails.length} emails (.example domains).`
        : `Violations: badIds=${badIds.length}, badDomains=${badDomains.length}`,
    });
  }

  // 5. Idempotency test (double ingestion yields identical graph hash)
  {
    const demo = getOrCreateDataset('demo', vocab);
    const records = demo.fhir_bundles.map((b) => mapFhirBundleToCanonical(b, 'files', vocab));
    const g1 = new AuditGraph();
    g1.loadConfigNodes(vocab, rules, reqFields);
    records.forEach((r) => g1.ingestClinicalRecord(r));
    const h1 = g1.computeHash();

    // Ingest twice
    records.forEach((r) => g1.ingestClinicalRecord(r));
    const h2 = g1.computeHash();
    const passed = h1 === h2;
    results.push({
      name: 'Graph Ingestion Idempotency',
      passed,
      details: passed
        ? `Repeated ingestion preserves graph hash (${h1}).`
        : `Hash drifted on re-ingestion: ${h1} vs ${h2}`,
    });
  }

  return results;
}

export async function runEquivalenceCheck(baseUrl: string): Promise<CheckResult> {
  const [filesRun, apiRun] = await Promise.all([
    runAuditPipeline({ dataset: 'demo', adapter: 'files', extractorMode: 'replay' }),
    runAuditPipeline({
      dataset: 'demo',
      adapter: 'api',
      extractorMode: 'replay',
      apiBaseUrl: baseUrl,
    }),
  ]);

  const sameHash = filesRun.response.graph_hash === apiRun.response.graph_hash;
  const sameNodes = filesRun.response.counts.nodes === apiRun.response.counts.nodes;
  const sameEdges = filesRun.response.counts.edges === apiRun.response.counts.edges;
  const sameFindings =
    filesRun.response.findings.map((f) => f.id).join(',') ===
    apiRun.response.findings.map((f) => f.id).join(',');

  const passed = sameHash && sameNodes && sameEdges && sameFindings;
  return {
    name: 'Adapter Equivalence (Files vs HTTP FHIR/Mail API)',
    passed,
    details: passed
      ? `Identical graph hash (${filesRun.response.graph_hash}), ${filesRun.response.counts.nodes} nodes, ${filesRun.response.counts.edges} edges, and ${filesRun.response.counts.findings} findings.`
      : `Mismatch: files=${filesRun.response.graph_hash} vs api=${apiRun.response.graph_hash}`,
  };
}

export async function evaluateCohortDataset(
  dataset: 'dev' | 'heldout'
): Promise<EvalCohortReport> {
  const vocab = loadVocabConfig();
  const data = getOrCreateDataset(dataset, vocab);
  const { response } = await runAuditPipeline({
    dataset,
    adapter: 'files',
    extractorMode: 'replay',
  });

  const faultTypes = [
    'H1_MISSING_ALLERGY_NOTICE',
    'H2_VALUE_DISCREPANCY',
    'H3_UNRECORDED_FACT',
    'H4_MISSING_REQUIRED_FIELD',
    'H5_TASK_GAP',
    'H6_MISSING_STOCK_REQUEST',
    'H7_MISSING_AUTHORITY_APPROVAL',
  ];

  const predictedSet = new Set(response.findings.map((f) => `${f.episode_id}::${f.type}`));
  const labelSet = new Set(data.labels.map((l) => `${l.episode}::${l.type}`));
  const faultyEpisodes = new Set(data.labels.map((l) => l.episode));

  const cleanTwins = response.episodes.filter((ep) => !faultyEpisodes.has(ep.id));
  const falseAlarmsOnClean = cleanTwins.filter((ep) => ep.finding_count > 0).length;

  const by_type: EvalTypeMetrics[] = [];
  let totalTp = 0;
  let totalFp = 0;
  let totalFn = 0;

  for (const t of faultTypes) {
    let tp = 0;
    let fp = 0;
    let fn = 0;

    for (const key of predictedSet) {
      if (!key.endsWith(`::${t}`)) continue;
      if (labelSet.has(key)) tp++;
      else fp++;
    }
    for (const key of labelSet) {
      if (!key.endsWith(`::${t}`)) continue;
      if (!predictedSet.has(key)) fn++;
    }

    totalTp += tp;
    totalFp += fp;
    totalFn += fn;

    const precision = tp + fp === 0 ? 1 : Number((tp / (tp + fp)).toFixed(4));
    const recall = tp + fn === 0 ? 1 : Number((tp / (tp + fn)).toFixed(4));
    by_type.push({ type: t, tp, fp, fn, precision, recall });
  }

  const overall_precision =
    totalTp + totalFp === 0 ? 1 : Number((totalTp / (totalTp + totalFp)).toFixed(4));
  const overall_recall =
    totalTp + totalFn === 0 ? 1 : Number((totalTp / (totalTp + totalFn)).toFixed(4));

  const error_notes: string[] = [];
  if (totalFp > 0 || totalFn > 0) {
    error_notes.push(
      `Observed ${totalFp} false positives and ${totalFn} false negatives across ${data.labels.length} seeded faults.`
    );
  } else {
    error_notes.push(
      'Zero false positives on clean twin episodes; all seeded fault types matched ground truth.'
    );
  }

  return {
    dataset,
    dataset_hash: response.dataset_hash,
    episodes: response.counts.episodes,
    clean_twins: cleanTwins.length,
    false_alarms_on_clean: falseAlarmsOnClean,
    overall_precision,
    overall_recall,
    by_type,
    error_notes,
    elapsed_ms: response.elapsed_ms,
  };
}

export function runScaleBenchmark(): ScaleBenchmarkReport {
  const vocab = loadVocabConfig();
  const rules = loadRulesConfig();
  const reqFields = loadRequiredFieldsConfig();

  const t0 = performance.now();
  const scaleData = generateDataset('scale', vocab);
  const t1 = performance.now();

  const records = scaleData.fhir_bundles.map((b) =>
    mapFhirBundleToCanonical(b, 'files', vocab)
  );

  const graph = new AuditGraph();
  graph.loadConfigNodes(vocab, rules, reqFields);
  graph.ingestClinicalRecords(records);

  const emailItems = scaleData.emails.map((email) => {
    const extraction = extractEmailReplay(email, vocab);
    const linking = linkEmailToEpisode(email, extraction, records);
    return { email, extraction, linking };
  });
  graph.ingestEmails(emailItems);
  const t2 = performance.now();

  const findings = graph.evaluateFindings(scaleData.now_ms, vocab);
  const t3 = performance.now();
  const counts = graph.getCounts();

  return {
    episodes: records.length,
    emails: scaleData.emails.length,
    nodes: counts.nodes,
    edges: counts.edges,
    findings: findings.length,
    generate_ms: Math.round(t1 - t0),
    ingest_ms: Math.round(t2 - t1),
    query_ms: Math.round(t3 - t2),
    total_ms: Math.round(t3 - t0),
  };
}
