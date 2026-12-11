import type {
  ClinicalFactInput,
  ClinicalRecordEvent,
  ClinicalTaskInput,
  EpisodeStage,
  VocabConfig,
} from '../core/types';
import { normalizeFactValue } from '../core/normalizer';
import type { FhirBundle } from '../synth/generator';

/**
 * Maps standard FHIR R4 Bundles into canonical ClinicalRecordEvent objects.
 * Both the local file adapter and the live HTTP FHIR R4 adapter invoke this exact mapper.
 */
export function mapFhirBundleToCanonical(
  bundle: FhirBundle,
  source: 'files' | 'api',
  vocab: VocabConfig
): ClinicalRecordEvent {
  const resources = bundle.entry.map((e) => e.resource);
  const patient = resources.find((r) => r.resourceType === 'Patient');
  const encounter = resources.find((r) => r.resourceType === 'Encounter');

  if (!patient || !encounter) {
    throw new Error('FHIR Bundle missing required Patient or Encounter resource');
  }

  const nameObj = Array.isArray(patient.name) ? (patient.name[0] as { given?: string[]; family?: string }) : {};
  const firstName = nameObj?.given?.[0] ?? 'Unknown';
  const familyName = nameObj?.family ?? 'Unknown';

  const epId = String(encounter.id);
  const patId = String(patient.id);
  const admittedIso = (encounter.period as { start?: string } | undefined)?.start;
  const admittedAt = admittedIso ? Date.parse(admittedIso) : Date.now();
  const stage = String(encounter.status ?? 'active_treatment') as EpisodeStage;
  const ward = String(encounter.ward ?? 'General Ward');
  const bed = String(encounter.bed ?? '00');

  const facts: ClinicalFactInput[] = [];
  const tasks: ClinicalTaskInput[] = [];

  for (const res of resources) {
    if (res.resourceType === 'Condition') {
      const text = String((res.code as { text?: string } | undefined)?.text ?? '');
      const recordedAt = res.recordedDate ? Date.parse(String(res.recordedDate)) : admittedAt;
      facts.push({
        id: String(res.id),
        kind: 'DIAGNOSIS',
        value_raw: text,
        value_norm: text.trim().toLowerCase(),
        critical: false,
        recorded_at: recordedAt,
      });
    } else if (res.resourceType === 'CarePlan') {
      const desc = String(res.description ?? '');
      const recordedAt = res.created ? Date.parse(String(res.created)) : admittedAt;
      facts.push({
        id: String(res.id),
        kind: 'DISCHARGE_PLAN',
        value_raw: desc,
        value_norm: desc.trim().toLowerCase(),
        critical: false,
        recorded_at: recordedAt,
      });
    } else if (res.resourceType === 'AllergyIntolerance') {
      const substance = String((res.code as { text?: string } | undefined)?.text ?? '');
      const recordedAt = res.recordedDate ? Date.parse(String(res.recordedDate)) : admittedAt;
      const isNew = Boolean(res.isNew);
      const kind = isNew ? 'ALLERGY_NEW' : 'ALLERGY_KNOWN';
      const norm = normalizeFactValue(kind, substance, vocab);
      facts.push({
        id: String(res.id),
        kind,
        value_raw: substance,
        value_norm: norm.norm,
        critical: isNew,
        recorded_at: recordedAt,
      });
    } else if (res.resourceType === 'MedicationRequest') {
      const medConcept = res.medicationCodeableConcept as
        | { text?: string; coding?: Array<{ code?: string; display?: string }> }
        | undefined;
      const medName = String(medConcept?.text ?? '');
      const medCode = medConcept?.coding?.[0]?.code;
      const doseRaw = String(
        (res.dosageInstruction as Array<{ text?: string }> | undefined)?.[0]?.text ?? ''
      );
      const recordedAt = res.authoredOn ? Date.parse(String(res.authoredOn)) : admittedAt;
      const norm = normalizeFactValue('DOSE', doseRaw, vocab, medName);

      facts.push({
        id: String(res.id),
        kind: 'DOSE',
        value_raw: `${medName} ${doseRaw}`.trim(),
        value_norm: norm.norm,
        medication_code: medCode ?? norm.med?.code,
        critical: false,
        recorded_at: recordedAt,
      });

      if (res.stockOut) {
        facts.push({
          id: `${res.id}-STOCKOUT`,
          kind: 'STOCK_OUT',
          value_raw: `${medName} stock-out`,
          value_norm: medName.toLowerCase(),
          medication_code: medCode ?? norm.med?.code,
          critical: true,
          recorded_at: recordedAt,
        });
      }

      if (res.approvalRequired) {
        facts.push({
          id: `${res.id}-APPROVAL`,
          kind: 'APPROVAL_REQUIRED',
          value_raw: `${medName} external approval required`,
          value_norm: medName.toLowerCase(),
          medication_code: medCode ?? norm.med?.code,
          critical: true,
          recorded_at: recordedAt,
        });
      }
    } else if (res.resourceType === 'Task') {
      tasks.push({
        id: String(res.id),
        title: String(res.description ?? 'Operational task'),
        status: String(res.status ?? 'open') as ClinicalTaskInput['status'],
        owner_area: res.ownerArea ? String(res.ownerArea) : undefined,
        due_at: res.dueAt ? Date.parse(String(res.dueAt)) : admittedAt + 24 * 3600000,
      });
    }
  }

  return {
    source,
    patient: {
      id: patId,
      name: `${firstName} ${familyName}`,
      surname: familyName,
    },
    episode: {
      id: epId,
      ficha_id: `FICHA-${epId}`,
      stage,
      admitted_at: admittedAt,
      ward,
      bed,
    },
    facts,
    tasks,
  };
}
