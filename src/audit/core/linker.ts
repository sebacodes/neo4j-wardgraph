import type {
  ClinicalRecordEvent,
  EmailExtractionResult,
  LinkingDecision,
  RawEmailEvent,
} from './types';

/**
 * Links extracted email references to hospital episodes deterministically.
 * Ambiguous surname matches are marked `unlinked_review` and never assigned randomly.
 */
export function linkEmailToEpisode(
  email: RawEmailEvent,
  extraction: EmailExtractionResult,
  records: ClinicalRecordEvent[]
): LinkingDecision {
  if (extraction.email_kind === 'OTHER' && extraction.mentions.length === 0) {
    return {
      email_id: email.id,
      episode_id: null,
      method: 'irrelevant',
      confidence: 0.95,
      candidate_episodes: [],
    };
  }

  const ref = extraction.patient_ref;

  // 1. Explicit Episode ID
  if (ref.episode_id) {
    const match = records.find(
      (r) => r.episode.id.toLowerCase() === ref.episode_id!.toLowerCase()
    );
    if (match) {
      return {
        email_id: email.id,
        episode_id: match.episode.id,
        method: 'episode_id',
        confidence: 1.0,
        candidate_episodes: [match.episode.id],
      };
    }
  }

  // 2. Explicit Patient ID
  if (ref.patient_id) {
    const matches = records.filter(
      (r) => r.patient.id.toLowerCase() === ref.patient_id!.toLowerCase()
    );
    if (matches.length === 1) {
      return {
        email_id: email.id,
        episode_id: matches[0].episode.id,
        method: 'patient_id',
        confidence: 0.98,
        candidate_episodes: [matches[0].episode.id],
      };
    }
    if (matches.length > 1) {
      return {
        email_id: email.id,
        episode_id: null,
        method: 'unlinked_review',
        confidence: 0,
        candidate_episodes: matches.map((m) => m.episode.id),
        note: `Multiple active episodes found for patient ${ref.patient_id}`,
      };
    }
  }

  // 3. Bed (with optional Ward)
  if (ref.bed) {
    const normBed = ref.bed.replace(/[^0-9a-z]/gi, '').toLowerCase();
    const matches = records.filter((r) => {
      const recBed = r.episode.bed.replace(/[^0-9a-z]/gi, '').toLowerCase();
      if (recBed !== normBed) return false;
      if (ref.ward) {
        return r.episode.ward.toLowerCase().includes(ref.ward.toLowerCase());
      }
      return true;
    });
    if (matches.length === 1) {
      return {
        email_id: email.id,
        episode_id: matches[0].episode.id,
        method: 'ward_bed',
        confidence: 0.88,
        candidate_episodes: [matches[0].episode.id],
      };
    }
    if (matches.length > 1) {
      return {
        email_id: email.id,
        episode_id: null,
        method: 'unlinked_review',
        confidence: 0,
        candidate_episodes: matches.map((m) => m.episode.id),
        note: `Ambiguous bed reference (bed ${ref.bed}) across wards`,
      };
    }
  }

  // 4. Surname only — must be unique, otherwise flag for manual review
  if (ref.surname) {
    const normSurname = ref.surname.trim().toLowerCase();
    const matches = records.filter(
      (r) => r.patient.surname.trim().toLowerCase() === normSurname
    );
    if (matches.length === 1) {
      return {
        email_id: email.id,
        episode_id: matches[0].episode.id,
        method: 'surname',
        confidence: 0.78,
        candidate_episodes: [matches[0].episode.id],
      };
    }
    if (matches.length > 1) {
      return {
        email_id: email.id,
        episode_id: null,
        method: 'unlinked_review',
        confidence: 0,
        candidate_episodes: matches.map((m) => m.episode.id),
        note: `Ambiguous surname "${ref.surname}" matches ${matches.length} patients`,
      };
    }
  }

  return {
    email_id: email.id,
    episode_id: null,
    method: 'unlinked_review',
    confidence: 0,
    candidate_episodes: [],
    note: 'No unambiguous episode, patient, bed, or surname identifier found',
  };
}
