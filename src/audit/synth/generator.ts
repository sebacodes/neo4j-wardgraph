import crypto from 'crypto';
import type {
  ClinicalRecordEvent,
  EpisodeStage,
  FindingType,
  GroundTruthLabel,
  RawEmailEvent,
  VocabConfig,
} from '../core/types';
import { normalizeFactValue } from '../core/normalizer';

/**
 * Deterministic synthetic clinical + hospital email dataset generator.
 * All identifiers use the SYN- prefix and all email addresses use .example domains.
 * Produces FHIR R4 bundles, RFC-2822 email payloads, and separate ground-truth labels.
 */

export interface FhirBundleResource {
  resourceType: string;
  id: string;
  [key: string]: unknown;
}

export interface FhirBundle {
  resourceType: 'Bundle';
  type: 'collection';
  entry: Array<{ resource: FhirBundleResource }>;
}

export interface GeneratedDataset {
  name: 'demo' | 'dev' | 'heldout' | 'scale';
  seed: number;
  now_ms: number;
  dataset_hash: string;
  fhir_bundles: FhirBundle[];
  emails: RawEmailEvent[];
  labels: GroundTruthLabel[];
}

const FIRST_NAMES = [
  'Olivia', 'Liam', 'Emma', 'Noah', 'Ava', 'Oliver', 'Sophia', 'Elijah',
  'Isabella', 'Lucas', 'Mia', 'Mason', 'Amelia', 'Ethan', 'Harper', 'Logan',
  'Evelyn', 'James', 'Charlotte', 'Benjamin', 'Grace', 'Henry', 'Chloe', 'Jack',
];

const SURNAMES = [
  'Miller', 'Davis', 'Garcia', 'Rodriguez', 'Wilson', 'Martinez', 'Anderson',
  'Taylor', 'Thomas', 'Hernandez', 'Moore', 'Martin', 'Jackson', 'Thompson',
  'White', 'Lopez', 'Lee', 'Gonzalez', 'Harris', 'Clark', 'Lewis', 'Robinson',
  'Walker', 'Perez', 'Hall', 'Young', 'Allen', 'Sanchez', 'Wright', 'King',
];

const WARDS = ['Ward 3A', 'Ward 4B', 'ICU North', 'Surgical Unit', 'Internal Med'];

const AREA_EMAILS: Record<string, string> = {
  Admission: 'admission@synthetic-hospital.example',
  Nursing: 'nursing.station@synthetic-hospital.example',
  'Attending Physician': 'attending.md@synthetic-hospital.example',
  Pharmacy: 'pharmacy@synthetic-hospital.example',
  'Supply Chain': 'supply.chain@synthetic-hospital.example',
  Quality: 'quality.audit@synthetic-hospital.example',
  'Health Authority': 'approvals@health-authority.example',
};

const ALLERGY_SUBSTANCES = ['Penicillin', 'Sulfa', 'Latex', 'Ibuprofen', 'Cephalosporin'];

// Fixed anchor timestamp: 2026-12-11T12:00:00Z
export const FIXED_NOW_MS = Date.UTC(2026, 11, 11, 12, 0, 0);

class SeededRng {
  private state: number;
  constructor(seed: number) {
    this.state = seed >>> 0;
  }
  next(): number {
    this.state = (1664525 * this.state + 1013904223) >>> 0;
    return this.state / 0x100000000;
  }
  int(min: number, max: number): number {
    return Math.floor(this.next() * (max - min + 1)) + min;
  }
  pick<T>(arr: readonly T[]): T {
    return arr[this.int(0, arr.length - 1)];
  }
}

export function generateDataset(
  name: 'demo' | 'dev' | 'heldout' | 'scale',
  vocab: VocabConfig,
  customSeed?: number
): GeneratedDataset {
  const defaultSeeds = { demo: 42, dev: 42, heldout: 1337, scale: 9001 };
  const seed = customSeed ?? defaultSeeds[name];
  const rng = new SeededRng(seed);

  const bundles: FhirBundle[] = [];
  const emails: RawEmailEvent[] = [];
  const labels: GroundTruthLabel[] = [];

  if (name === 'demo') {
    buildDemoDataset(rng, vocab, bundles, emails, labels);
  } else {
    const counts =
      name === 'dev'
        ? { perFaultType: 14, cleanTwins: 102 }
        : name === 'heldout'
          ? { perFaultType: 10, cleanTwins: 50 }
          : { perFaultType: 350, cleanTwins: 2550 }; // 5,000 total episodes

    buildCohortDataset(name, rng, vocab, counts.perFaultType, counts.cleanTwins, bundles, emails, labels);
  }

  const hash = crypto
    .createHash('sha256')
    .update(JSON.stringify({ name, seed, episodes: bundles.length, emails: emails.length }))
    .digest('hex')
    .slice(0, 16);

  return {
    name,
    seed,
    now_ms: FIXED_NOW_MS,
    dataset_hash: hash,
    fhir_bundles: bundles,
    emails,
    labels,
  };
}

function buildDemoDataset(
  rng: SeededRng,
  vocab: VocabConfig,
  bundles: FhirBundle[],
  emails: RawEmailEvent[],
  labels: GroundTruthLabel[]
): void {
  const specs: Array<{
    epNum: number;
    fault: FindingType | 'CLEAN_EQUIV' | 'CLEAN_KNOWN_ALLERGY';
    first: string;
    last: string;
    ward: string;
    bed: string;
  }> = [
    { epNum: 1, fault: 'H1_MISSING_ALLERGY_NOTICE', first: 'Elena', last: 'Perez', ward: 'Ward 3A', bed: '12' },
    { epNum: 2, fault: 'H2_VALUE_DISCREPANCY', first: 'Marcus', last: 'Miller', ward: 'Ward 4B', bed: '04' },
    { epNum: 3, fault: 'H6_MISSING_STOCK_REQUEST', first: 'Clara', last: 'Wilson', ward: 'ICU North', bed: '07' },
    { epNum: 4, fault: 'H7_MISSING_AUTHORITY_APPROVAL', first: 'David', last: 'Taylor', ward: 'Internal Med', bed: '19' },
    { epNum: 5, fault: 'CLEAN_EQUIV', first: 'Hannah', last: 'Anderson', ward: 'Surgical Unit', bed: '02' },
    { epNum: 6, fault: 'CLEAN_KNOWN_ALLERGY', first: 'Lucas', last: 'Garcia', ward: 'Ward 3A', bed: '15' },
  ];

  let emailCounter = 1;
  for (const spec of specs) {
    const epId = `SYN-E-${String(spec.epNum).padStart(4, '0')}`;
    const patId = `SYN-P-${String(spec.epNum).padStart(4, '0')}`;
    const admittedAt = FIXED_NOW_MS - 40 * 3600000;

    if (spec.fault === 'H1_MISSING_ALLERGY_NOTICE') {
      bundles.push(
        makeFhirBundle({
          epId,
          patId,
          first: spec.first,
          last: spec.last,
          ward: spec.ward,
          bed: spec.bed,
          stage: 'active_treatment',
          admittedAt,
          diagnosis: 'Community-acquired pneumonia',
          allergies: [{ substance: 'Penicillin', isNew: true, recordedAt: FIXED_NOW_MS - 30 * 3600000 }],
          meds: [{ name: 'Ceftriaxone', dose: '1000 mg q24h', recordedAt: FIXED_NOW_MS - 29 * 3600000 }],
          vocab,
        })
      );
      // Sent to Nursing instead of Pharmacy -> still triggers H1!
      emails.push(
        makeEmail({
          id: `SYN-M-${String(emailCounter++).padStart(5, '0')}`,
          sentAt: FIXED_NOW_MS - 28 * 3600000,
          fromArea: 'Attending Physician',
          toArea: 'Nursing',
          subject: `New allergy note pt bed ${spec.bed}`,
          body: `Hi team, patient ${spec.first} ${spec.last} (${epId}, bed ${spec.bed}) developed a new allergy to Penicillin today. Please chart and avoid beta-lactams.`,
        })
      );
      labels.push({
        episode: epId,
        type: 'H1_MISSING_ALLERGY_NOTICE',
        rule: 'R-ALLERGY-TO-PHARMACY',
        fact: 'ALLERGY_NEW:penicillin',
        note: 'Allergy notice sent to Nursing instead of Pharmacy',
      });
    } else if (spec.fault === 'H2_VALUE_DISCREPANCY') {
      bundles.push(
        makeFhirBundle({
          epId,
          patId,
          first: spec.first,
          last: spec.last,
          ward: spec.ward,
          bed: spec.bed,
          stage: 'active_treatment',
          admittedAt,
          diagnosis: 'Acute pyelonephritis',
          allergies: [],
          meds: [{ name: 'Amoxicillin', dose: '500 mg q8h', recordedAt: FIXED_NOW_MS - 20 * 3600000 }],
          vocab,
        })
      );
      emails.push(
        makeEmail({
          id: `SYN-M-${String(emailCounter++).padStart(5, '0')}`,
          sentAt: FIXED_NOW_MS - 18 * 3600000,
          fromArea: 'Attending Physician',
          toArea: 'Pharmacy',
          subject: `RE: Rx update bed ${spec.bed} (${spec.last})`,
          body: `Confirmed from rounds: ${epId} (${spec.last}, bed ${spec.bed}) stays on amoxi 1000 mg q8h starting tonight. Thanks.`,
        })
      );
      labels.push({
        episode: epId,
        type: 'H2_VALUE_DISCREPANCY',
        fact: 'DOSE:amoxicillin',
        note: 'Record has 500 mg q8h while email says 1000 mg q8h',
      });
    } else if (spec.fault === 'H6_MISSING_STOCK_REQUEST') {
      bundles.push(
        makeFhirBundle({
          epId,
          patId,
          first: spec.first,
          last: spec.last,
          ward: spec.ward,
          bed: spec.bed,
          stage: 'active_treatment',
          admittedAt: FIXED_NOW_MS - 50 * 3600000,
          diagnosis: 'Sepsis secondary to intra-abdominal source',
          allergies: [],
          meds: [{ name: 'Meropenem', dose: '1000 mg q8h', recordedAt: FIXED_NOW_MS - 30 * 3600000, stockOut: true }],
          vocab,
        })
      );
      emails.push(
        makeEmail({
          id: `SYN-M-${String(emailCounter++).padStart(5, '0')}`,
          sentAt: FIXED_NOW_MS - 27 * 3600000,
          fromArea: 'Pharmacy',
          toArea: 'Nursing',
          subject: `Ward stock update (${epId})`,
          body: `FYI for ${epId} (bed ${spec.bed}): Meropenem vial stock is depleted on ward shelf; awaiting restock.`,
        })
      );
      labels.push({
        episode: epId,
        type: 'H6_MISSING_STOCK_REQUEST',
        rule: 'R-STOCKOUT-TO-SUPPLY',
        fact: 'STOCK_OUT:meropenem',
        note: 'Stock-out recorded without STOCK_REQUEST email to Supply Chain',
      });
    } else if (spec.fault === 'H7_MISSING_AUTHORITY_APPROVAL') {
      bundles.push(
        makeFhirBundle({
          epId,
          patId,
          first: spec.first,
          last: spec.last,
          ward: spec.ward,
          bed: spec.bed,
          stage: 'active_treatment',
          admittedAt: FIXED_NOW_MS - 96 * 3600000,
          diagnosis: 'MRSA bacteremia',
          allergies: [],
          meds: [{ name: 'Vancomycin', dose: '1000 mg q12h', recordedAt: FIXED_NOW_MS - 80 * 3600000, approvalRequired: true }],
          vocab,
        })
      );
      emails.push(
        makeEmail({
          id: `SYN-M-${String(emailCounter++).padStart(5, '0')}`,
          sentAt: FIXED_NOW_MS - 78 * 3600000,
          fromArea: 'Pharmacy',
          toArea: 'Health Authority',
          subject: `Restricted antimicrobial request ${epId}`,
          body: `Requesting external authorization for Vancomycin 1000 mg q12h on ${epId} (bed ${spec.bed}).`,
        })
      );
      labels.push({
        episode: epId,
        type: 'H7_MISSING_AUTHORITY_APPROVAL',
        rule: 'R-APPROVAL-FROM-AGENCY',
        fact: 'APPROVAL_REQUIRED:vancomycin',
        note: 'Request sent over 72h ago with no approval reply from Health Authority',
      });
    } else if (spec.fault === 'CLEAN_EQUIV') {
      bundles.push(
        makeFhirBundle({
          epId,
          patId,
          first: spec.first,
          last: spec.last,
          ward: spec.ward,
          bed: spec.bed,
          stage: 'active_treatment',
          admittedAt,
          diagnosis: 'Cellulitis of lower limb',
          allergies: [{ substance: 'Sulfa', isNew: true, recordedAt: FIXED_NOW_MS - 26 * 3600000 }],
          meds: [{ name: 'Amoxicillin', dose: '500 mg q8h', recordedAt: FIXED_NOW_MS - 25 * 3600000 }],
          vocab,
        })
      );
      // Valid allergy notice to Pharmacy within 2h
      emails.push(
        makeEmail({
          id: `SYN-M-${String(emailCounter++).padStart(5, '0')}`,
          sentAt: FIXED_NOW_MS - 24 * 3600000,
          fromArea: 'Nursing',
          toArea: 'Pharmacy',
          subject: `Allergy notice ${epId}`,
          body: `Patient ${spec.first} ${spec.last} (${epId}, bed ${spec.bed}) has a new allergy to Sulfa. Please flag profile.`,
        })
      );
      // Equivalent dose expressed as 0.5 g c/8h -> must NOT trigger H2 discrepancy!
      emails.push(
        makeEmail({
          id: `SYN-M-${String(emailCounter++).padStart(5, '0')}`,
          sentAt: FIXED_NOW_MS - 22 * 3600000,
          fromArea: 'Attending Physician',
          toArea: 'Pharmacy',
          subject: `RE: dose check bed ${spec.bed}`,
          body: `For ${epId} (${spec.last}), keeping amoxi 0.5 g c/8h as charted.`,
        })
      );
    } else {
      // CLEAN_KNOWN_ALLERGY (known at admission -> not ALLERGY_NEW -> must NOT trigger H1)
      bundles.push(
        makeFhirBundle({
          epId,
          patId,
          first: spec.first,
          last: spec.last,
          ward: spec.ward,
          bed: spec.bed,
          stage: 'admitted',
          admittedAt: FIXED_NOW_MS - 12 * 3600000,
          diagnosis: 'Uncomplicated cystitis',
          allergies: [{ substance: 'Latex', isNew: false, recordedAt: FIXED_NOW_MS - 12 * 3600000 }],
          meds: [{ name: 'Acetaminophen', dose: '500 mg q6h', recordedAt: FIXED_NOW_MS - 11 * 3600000 }],
          vocab,
        })
      );
    }
  }

  // Add ~15 noisy irrelevant operational emails (shift swaps, "ok thanks", cafeteria)
  for (let i = 0; i < 16; i++) {
    emails.push(makeIrrelevantNoiseEmail(`SYN-M-${String(emailCounter++).padStart(5, '0')}`, rng));
  }
}

function buildCohortDataset(
  datasetName: 'dev' | 'heldout' | 'scale',
  rng: SeededRng,
  vocab: VocabConfig,
  perFaultType: number,
  cleanTwins: number,
  bundles: FhirBundle[],
  emails: RawEmailEvent[],
  labels: GroundTruthLabel[]
): void {
  const faultTypes: FindingType[] = [
    'H1_MISSING_ALLERGY_NOTICE',
    'H2_VALUE_DISCREPANCY',
    'H3_UNRECORDED_FACT',
    'H4_MISSING_REQUIRED_FIELD',
    'H5_TASK_GAP',
    'H6_MISSING_STOCK_REQUEST',
    'H7_MISSING_AUTHORITY_APPROVAL',
  ];

  let epCounter = 1;
  let emailCounter = 1;
  const isHeldout = datasetName === 'heldout';

  for (const faultType of faultTypes) {
    for (let i = 0; i < perFaultType; i++) {
      const epId = `SYN-E-${String(epCounter).padStart(5, '0')}`;
      const patId = `SYN-P-${String(epCounter).padStart(5, '0')}`;
      epCounter++;
      const first = rng.pick(FIRST_NAMES);
      const last = rng.pick(SURNAMES);
      const ward = rng.pick(WARDS);
      const bed = String(rng.int(1, 32)).padStart(2, '0');
      const admittedAt = FIXED_NOW_MS - rng.int(36, 120) * 3600000;

      if (faultType === 'H1_MISSING_ALLERGY_NOTICE') {
        const sub = rng.pick(ALLERGY_SUBSTANCES);
        const recAt = FIXED_NOW_MS - rng.int(26, 48) * 3600000;
        bundles.push(
          makeFhirBundle({
            epId, patId, first, last, ward, bed, stage: 'active_treatment', admittedAt,
            diagnosis: 'Acute bronchitis',
            allergies: [{ substance: sub, isNew: true, recordedAt: recAt }],
            meds: [{ name: 'Acetaminophen', dose: '500 mg q8h', recordedAt: recAt }],
            vocab,
          })
        );
        // Half send to wrong area, half omit email completely
        if (i % 2 === 0) {
          emails.push(
            makeEmail({
              id: `SYN-M-${String(emailCounter++).padStart(6, '0')}`,
              sentAt: recAt + 2 * 3600000,
              fromArea: 'Nursing',
              toArea: 'Admission',
              subject: isHeldout ? `Allergy flag ${epId}` : `pt ${epId} allergy note`,
              body: isHeldout
                ? `Heads up: ${epId} (bed ${bed}) showed new reaction to ${sub}. Logged in chart.`
                : `Hi, pt ${last} (${epId}) has new allergy to ${sub}. Sent for admin awareness.`,
            })
          );
        }
        labels.push({ episode: epId, type: faultType, rule: 'R-ALLERGY-TO-PHARMACY', fact: `ALLERGY_NEW:${sub.toLowerCase()}`, note: 'Missing Pharmacy allergy notice within 24h' });
      } else if (faultType === 'H2_VALUE_DISCREPANCY') {
        const med = vocab.medications[i % 4]; // Amoxicillin, Amox-Clav, Ceftriaxone, Levofloxacin
        const recAt = FIXED_NOW_MS - rng.int(10, 30) * 3600000;
        bundles.push(
          makeFhirBundle({
            epId, patId, first, last, ward, bed, stage: 'active_treatment', admittedAt,
            diagnosis: 'Soft tissue infection',
            allergies: [],
            meds: [{ name: med.name, dose: '500 mg q8h', recordedAt: recAt }],
            vocab,
          })
        );
        const syn = rng.pick(med.synonyms);
        emails.push(
          makeEmail({
            id: `SYN-M-${String(emailCounter++).padStart(6, '0')}`,
            sentAt: recAt + 3600000,
            fromArea: 'Attending Physician',
            toArea: 'Pharmacy',
            subject: `RE: Rx ${epId}`,
            body: isHeldout
              ? `Updated order for ${epId} (bed ${bed}): switch ${syn} to 1000 mg q12h.`
              : `Confirming yesterday's note, pt ${epId} gets ${syn} 1000 mg q12h.`,
          })
        );
        labels.push({ episode: epId, type: faultType, fact: `DOSE:${med.name.toLowerCase()}`, note: 'Chart 500 mg q8h vs email 1000 mg q12h' });
      } else if (faultType === 'H3_UNRECORDED_FACT') {
        const sub = rng.pick(ALLERGY_SUBSTANCES);
        const recAt = FIXED_NOW_MS - rng.int(10, 24) * 3600000;
        bundles.push(
          makeFhirBundle({
            epId, patId, first, last, ward, bed, stage: 'active_treatment', admittedAt,
            diagnosis: 'Gastroenteritis',
            allergies: [],
            meds: [{ name: 'Omeprazole', dose: '20 mg q24h', recordedAt: recAt }],
            vocab,
          })
        );
        emails.push(
          makeEmail({
            id: `SYN-M-${String(emailCounter++).padStart(6, '0')}`,
            sentAt: recAt + 2 * 3600000,
            fromArea: 'Nursing',
            toArea: 'Attending Physician',
            subject: `Uncharted allergy ${epId}`,
            body: isHeldout
              ? `Doctor, ${epId} mentioned new reaction to ${sub} during rounds; not yet in the EHR.`
              : `FYI ${epId} bed ${bed} reported new allergy to ${sub}, needs charting.`,
          })
        );
        labels.push({ episode: epId, type: faultType, fact: `ALLERGY_NEW:${sub.toLowerCase()}`, note: 'Email reports new allergy absent from EHR' });
      } else if (faultType === 'H4_MISSING_REQUIRED_FIELD') {
        const stage: EpisodeStage = i % 2 === 0 ? 'active_treatment' : 'discharge_pending';
        bundles.push(
          makeFhirBundle({
            epId, patId, first, last, ward, bed, stage, admittedAt,
            diagnosis: stage === 'active_treatment' ? '' : 'Pneumonia resolved',
            dischargePlan: stage === 'discharge_pending' ? '' : undefined,
            allergies: [],
            meds: [{ name: 'Acetaminophen', dose: '500 mg q8h', recordedAt: admittedAt + 3600000 }],
            vocab,
          })
        );
        labels.push({ episode: epId, type: faultType, note: `Missing required field for stage ${stage}` });
      } else if (faultType === 'H5_TASK_GAP') {
        bundles.push(
          makeFhirBundle({
            epId, patId, first, last, ward, bed, stage: 'active_treatment', admittedAt,
            diagnosis: 'Heart failure exacerbation',
            allergies: [],
            meds: [{ name: 'Furosemide', dose: '40 mg q12h', recordedAt: admittedAt + 3600000 }],
            tasks: [
              {
                id: `SYN-T-${epId}-1`,
                title: i % 2 === 0 ? 'Reconcile discharge meds' : 'Verify renal panel',
                status: 'open',
                ownerArea: i % 2 === 0 ? undefined : 'Nursing',
                dueAt: i % 2 === 0 ? FIXED_NOW_MS + 12 * 3600000 : FIXED_NOW_MS - 10 * 3600000,
              },
            ],
            vocab,
          })
        );
        labels.push({ episode: epId, type: faultType, note: i % 2 === 0 ? 'Task unassigned' : 'Task overdue' });
      } else if (faultType === 'H6_MISSING_STOCK_REQUEST') {
        const recAt = FIXED_NOW_MS - rng.int(26, 48) * 3600000;
        const med = i % 2 === 0 ? 'Meropenem' : 'Caspofungin';
        bundles.push(
          makeFhirBundle({
            epId, patId, first, last, ward, bed, stage: 'active_treatment', admittedAt,
            diagnosis: 'Neutropenic fever',
            allergies: [],
            meds: [{ name: med, dose: '1000 mg q8h', recordedAt: recAt, stockOut: true }],
            vocab,
          })
        );
        labels.push({ episode: epId, type: faultType, rule: 'R-STOCKOUT-TO-SUPPLY', note: 'Missing STOCK_REQUEST to Supply Chain' });
      } else if (faultType === 'H7_MISSING_AUTHORITY_APPROVAL') {
        const recAt = FIXED_NOW_MS - rng.int(75, 110) * 3600000;
        const med = i % 2 === 0 ? 'Vancomycin' : 'Rituximab';
        bundles.push(
          makeFhirBundle({
            epId, patId, first, last, ward, bed, stage: 'active_treatment', admittedAt,
            diagnosis: 'Severe systemic infection',
            allergies: [],
            meds: [{ name: med, dose: '1000 mg q12h', recordedAt: recAt, approvalRequired: true }],
            vocab,
          })
        );
        labels.push({ episode: epId, type: faultType, rule: 'R-APPROVAL-FROM-AGENCY', note: 'Missing APPROVAL_GRANTED from Health Authority within 72h' });
      }
    }
  }

  // Clean twin episodes (same clinical richness, properly communicated)
  for (let i = 0; i < cleanTwins; i++) {
    const epId = `SYN-E-${String(epCounter).padStart(5, '0')}`;
    const patId = `SYN-P-${String(epCounter).padStart(5, '0')}`;
    epCounter++;
    const first = rng.pick(FIRST_NAMES);
    const last = rng.pick(SURNAMES);
    const ward = rng.pick(WARDS);
    const bed = String(rng.int(1, 32)).padStart(2, '0');
    const admittedAt = FIXED_NOW_MS - rng.int(30, 80) * 3600000;
    const scenario = i % 4;

    if (scenario === 0) {
      // Properly notified allergy within 3h
      const sub = rng.pick(ALLERGY_SUBSTANCES);
      const recAt = FIXED_NOW_MS - 30 * 3600000;
      bundles.push(
        makeFhirBundle({
          epId, patId, first, last, ward, bed, stage: 'active_treatment', admittedAt,
          diagnosis: 'Pneumonia',
          allergies: [{ substance: sub, isNew: true, recordedAt: recAt }],
          meds: [{ name: 'Amoxicillin', dose: '500 mg q8h', recordedAt: recAt }],
          vocab,
        })
      );
      emails.push(
        makeEmail({
          id: `SYN-M-${String(emailCounter++).padStart(6, '0')}`,
          sentAt: recAt + 3 * 3600000,
          fromArea: 'Nursing',
          toArea: 'Pharmacy',
          subject: `Allergy notice ${epId}`,
          body: `New allergy to ${sub} charted for ${epId} (bed ${bed}). Please update dispensing profile.`,
        })
      );
    } else if (scenario === 1) {
      // Equivalent dose (0.5 g vs 500 mg) -> should not false-alarm
      const recAt = FIXED_NOW_MS - 20 * 3600000;
      bundles.push(
        makeFhirBundle({
          epId, patId, first, last, ward, bed, stage: 'active_treatment', admittedAt,
          diagnosis: 'Cellulitis',
          allergies: [],
          meds: [{ name: 'Amoxicillin', dose: '500 mg q8h', recordedAt: recAt }],
          vocab,
        })
      );
      emails.push(
        makeEmail({
          id: `SYN-M-${String(emailCounter++).padStart(6, '0')}`,
          sentAt: recAt + 2 * 3600000,
          fromArea: 'Attending Physician',
          toArea: 'Pharmacy',
          subject: `Rx confirm ${epId}`,
          body: `Continuing amoxi 0.5 g c/8h for ${epId}.`,
        })
      );
    } else if (scenario === 2) {
      // Stock-out properly requested to Supply Chain within 4h
      const recAt = FIXED_NOW_MS - 32 * 3600000;
      bundles.push(
        makeFhirBundle({
          epId, patId, first, last, ward, bed, stage: 'active_treatment', admittedAt,
          diagnosis: 'Sepsis',
          allergies: [],
          meds: [{ name: 'Meropenem', dose: '1000 mg q8h', recordedAt: recAt, stockOut: true }],
          vocab,
        })
      );
      emails.push(
        makeEmail({
          id: `SYN-M-${String(emailCounter++).padStart(6, '0')}`,
          sentAt: recAt + 4 * 3600000,
          fromArea: 'Pharmacy',
          toArea: 'Supply Chain',
          subject: `Stock-out restock request ${epId}`,
          body: `Stock out for Meropenem on ${epId}. Requesting emergency replenishment.`,
        })
      );
    } else {
      // Clean discharge_pending with discharge plan and completed task
      bundles.push(
        makeFhirBundle({
          epId, patId, first, last, ward, bed, stage: 'discharge_pending', admittedAt,
          diagnosis: 'Type 2 diabetes mellitus',
          dischargePlan: 'Follow up with primary care in 7 days',
          allergies: [{ substance: 'Aspirin', isNew: false, recordedAt: admittedAt }],
          meds: [{ name: 'Metformin', dose: '500 mg q12h', recordedAt: admittedAt + 3600000 }],
          tasks: [{ id: `SYN-T-${epId}-1`, title: 'Discharge summary signed', status: 'done', ownerArea: 'Attending Physician', dueAt: FIXED_NOW_MS + 3600000 }],
          vocab,
        })
      );
    }
  }

  // Add irrelevant operational noise emails (~60% noise floor, ~5 total emails per episode)
  const targetTotalEmails = bundles.length * 5;
  const targetNoiseCount = Math.max(Math.round(emails.length * 1.5), targetTotalEmails - emails.length);
  for (let i = 0; i < targetNoiseCount; i++) {
    emails.push(makeIrrelevantNoiseEmail(`SYN-M-${String(emailCounter++).padStart(6, '0')}`, rng));
  }
}

function makeFhirBundle(opts: {
  epId: string;
  patId: string;
  first: string;
  last: string;
  ward: string;
  bed: string;
  stage: EpisodeStage;
  admittedAt: number;
  diagnosis: string;
  dischargePlan?: string;
  allergies: Array<{ substance: string; isNew: boolean; recordedAt: number }>;
  meds: Array<{ name: string; dose: string; recordedAt: number; stockOut?: boolean; approvalRequired?: boolean }>;
  tasks?: Array<{ id: string; title: string; status: 'open' | 'in_progress' | 'done'; ownerArea?: string; dueAt: number }>;
  vocab: VocabConfig;
}): FhirBundle {
  const entry: Array<{ resource: FhirBundleResource }> = [
    {
      resource: {
        resourceType: 'Patient',
        id: opts.patId,
        name: [{ given: [opts.first], family: opts.last }],
      },
    },
    {
      resource: {
        resourceType: 'Encounter',
        id: opts.epId,
        subject: { reference: `Patient/${opts.patId}` },
        status: opts.stage,
        period: { start: new Date(opts.admittedAt).toISOString() },
        location: [{ location: { display: `${opts.ward} / Bed ${opts.bed}` } }],
        ward: opts.ward,
        bed: opts.bed,
      },
    },
  ];

  if (opts.diagnosis) {
    entry.push({
      resource: {
        resourceType: 'Condition',
        id: `${opts.epId}-COND-1`,
        encounter: { reference: `Encounter/${opts.epId}` },
        code: { text: opts.diagnosis },
        recordedDate: new Date(opts.admittedAt).toISOString(),
      },
    });
  }

  if (opts.dischargePlan) {
    entry.push({
      resource: {
        resourceType: 'CarePlan',
        id: `${opts.epId}-PLAN-1`,
        encounter: { reference: `Encounter/${opts.epId}` },
        description: opts.dischargePlan,
        created: new Date(opts.admittedAt + 3600000).toISOString(),
      },
    });
  }

  opts.allergies.forEach((a, idx) => {
    entry.push({
      resource: {
        resourceType: 'AllergyIntolerance',
        id: `${opts.epId}-ALG-${idx + 1}`,
        encounter: { reference: `Encounter/${opts.epId}` },
        code: { text: a.substance },
        recordedDate: new Date(a.recordedAt).toISOString(),
        isNew: a.isNew,
      },
    });
  });

  opts.meds.forEach((m, idx) => {
    const medSpec = opts.vocab.medications.find(
      (vm) => vm.name.toLowerCase() === m.name.toLowerCase()
    );
    const norm = normalizeFactValue('DOSE', m.dose, opts.vocab, m.name);
    entry.push({
      resource: {
        resourceType: 'MedicationRequest',
        id: `${opts.epId}-MED-${idx + 1}`,
        encounter: { reference: `Encounter/${opts.epId}` },
        medicationCodeableConcept: {
          text: m.name,
          coding: medSpec ? [{ system: 'http://www.whocc.no/atc', code: medSpec.code, display: medSpec.name }] : [],
        },
        dosageInstruction: [{ text: m.dose }],
        normalizedDose: norm.norm,
        authoredOn: new Date(m.recordedAt).toISOString(),
        stockOut: Boolean(m.stockOut),
        approvalRequired: Boolean(m.approvalRequired),
      },
    });
  });

  (opts.tasks ?? []).forEach((t) => {
    entry.push({
      resource: {
        resourceType: 'Task',
        id: t.id,
        encounter: { reference: `Encounter/${opts.epId}` },
        description: t.title,
        status: t.status,
        ownerArea: t.ownerArea,
        dueAt: new Date(t.dueAt).toISOString(),
      },
    });
  });

  return { resourceType: 'Bundle', type: 'collection', entry };
}

function makeEmail(opts: {
  id: string;
  sentAt: number;
  fromArea: string;
  toArea: string;
  subject: string;
  body: string;
}): RawEmailEvent {
  const from = AREA_EMAILS[opts.fromArea] ?? 'staff@synthetic-hospital.example';
  const to = AREA_EMAILS[opts.toArea] ?? 'ward@synthetic-hospital.example';
  return {
    source: 'files',
    id: opts.id,
    thread_id: `THR-${opts.id}`,
    sent_at: opts.sentAt,
    from,
    to: [to],
    subject: opts.subject,
    body: opts.body,
    participants: [
      { address: from, area: opts.fromArea, role: 'from' },
      { address: to, area: opts.toArea, role: 'to' },
    ],
  };
}

function makeIrrelevantNoiseEmail(id: string, rng: SeededRng): RawEmailEvent {
  const templates = [
    {
      fromArea: 'Nursing',
      toArea: 'Nursing',
      subject: 'RE: Weekend shift swap',
      body: 'Ok thanks, I can cover the Saturday night shift on Ward 3A.',
    },
    {
      fromArea: 'Supply Chain',
      toArea: 'Nursing',
      subject: 'Gloves & gauze delivery schedule',
      body: 'Weekly non-medication consumables cart arrives tomorrow at 09:00.',
    },
    {
      fromArea: 'Quality',
      toArea: 'Attending Physician',
      subject: 'Monthly morbidity & mortality meeting',
      body: 'Reminder: conference room B at 14:00. Please review the agenda.',
    },
    {
      fromArea: 'Admission',
      toArea: 'Nursing',
      subject: 'Fwd: Bed cleaning turnaround',
      body: 'Housekeeping cleared room 14; ready for next scheduled intake.',
    },
  ];
  const tpl = rng.pick(templates);
  return makeEmail({
    id,
    sentAt: FIXED_NOW_MS - rng.int(1, 72) * 3600000,
    fromArea: tpl.fromArea,
    toArea: tpl.toArea,
    subject: tpl.subject,
    body: tpl.body,
  });
}
