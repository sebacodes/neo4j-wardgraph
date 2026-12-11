import type { ClinicalRecordEvent, RawEmailEvent, VocabConfig } from '../core/types';
import { generateDataset, type GeneratedDataset } from '../synth/generator';
import { mapFhirBundleToCanonical } from './fhir_mapper';

/**
 * File-based ingestion adapter (FHIR R4 bundles + RFC-2822 emails).
 * Produces canonical events identical in schema to the live API adapter.
 */
export interface IngestionPort {
  loadDataset(
    dataset: 'demo' | 'dev' | 'heldout' | 'scale',
    vocab: VocabConfig
  ): Promise<{
    now_ms: number;
    dataset_hash: string;
    records: ClinicalRecordEvent[];
    emails: RawEmailEvent[];
  }>;
}

const datasetCache = new Map<string, GeneratedDataset>();

export function getOrCreateDataset(
  name: 'demo' | 'dev' | 'heldout' | 'scale',
  vocab: VocabConfig
): GeneratedDataset {
  const existing = datasetCache.get(name);
  if (existing) return existing;
  const generated = generateDataset(name, vocab);
  datasetCache.set(name, generated);
  return generated;
}

export class FilesAdapter implements IngestionPort {
  async loadDataset(
    dataset: 'demo' | 'dev' | 'heldout' | 'scale',
    vocab: VocabConfig
  ) {
    const data = getOrCreateDataset(dataset, vocab);
    const records = data.fhir_bundles.map((b) =>
      mapFhirBundleToCanonical(b, 'files', vocab)
    );
    const emails = data.emails.map((e) => ({ ...e, source: 'files' as const }));

    return {
      now_ms: data.now_ms,
      dataset_hash: data.dataset_hash,
      records,
      emails,
    };
  }
}
