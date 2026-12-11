import type { ClinicalRecordEvent, RawEmailEvent, VocabConfig } from '../core/types';
import type { FhirBundle } from '../synth/generator';
import { mapFhirBundleToCanonical } from './fhir_mapper';
import type { IngestionPort } from './files_adapter';

/**
 * Live HTTP API adapter connecting to standard FHIR R4 (/fhir/r4/Bundle)
 * and Mailbox (/mail/imap/messages) endpoints over HTTP.
 * Uses the exact same canonical mappers as FilesAdapter.
 */
export class ApiAdapter implements IngestionPort {
  private baseUrl: string;

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl.replace(/\/$/, '');
  }

  async loadDataset(
    dataset: 'demo' | 'dev' | 'heldout' | 'scale',
    vocab: VocabConfig
  ) {
    const [fhirRes, mailRes] = await Promise.all([
      fetch(`${this.baseUrl}/fhir/r4/Bundle?dataset=${dataset}`),
      fetch(`${this.baseUrl}/mail/imap/messages?dataset=${dataset}`),
    ]);

    if (!fhirRes.ok) {
      throw new Error(`FHIR R4 API request failed with status ${fhirRes.status}`);
    }
    if (!mailRes.ok) {
      throw new Error(`Mailbox IMAP API request failed with status ${mailRes.status}`);
    }

    const fhirPayload = (await fhirRes.json()) as {
      now_ms: number;
      dataset_hash: string;
      bundles: FhirBundle[];
    };
    const mailPayload = (await mailRes.json()) as {
      messages: RawEmailEvent[];
    };

    const records: ClinicalRecordEvent[] = fhirPayload.bundles.map((b) =>
      mapFhirBundleToCanonical(b, 'api', vocab)
    );
    const emails: RawEmailEvent[] = mailPayload.messages.map((m) => ({
      ...m,
      source: 'api',
    }));

    return {
      now_ms: fhirPayload.now_ms,
      dataset_hash: fhirPayload.dataset_hash,
      records,
      emails,
    };
  }
}
