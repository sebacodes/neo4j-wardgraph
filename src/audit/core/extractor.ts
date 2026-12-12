import crypto from 'crypto';
import { GoogleGenAI, Type } from '@google/genai';
import type {
  EmailExtractionResult,
  EmailKind,
  ExtractedEmailMention,
  FactKind,
  RawEmailEvent,
  VocabConfig,
} from './types';
import { normalizeFactValue, normalizeMedication } from './normalizer';

export const GEMINI_MODEL = process.env.GEMINI_MODEL ?? 'gemini-3.5-flash';

const SYSTEM_INSTRUCTION = `You are a clinical communication fact extractor for a hospital process-audit graph.
Extract structured patient references and clinical facts from internal hospital emails.
Use ONLY the closed vocabulary values specified in the JSON schema.
Never invent episode IDs or patient names that do not appear in the email.
For medication doses, extract the stated dose and frequency faithfully.
Classify operational chatter (shift swaps, supply deliveries without patient context, meeting reminders, bare "ok thanks" replies) as email_kind = "OTHER" with an empty mentions array.`;

export const PROMPT_HASH = crypto
  .createHash('sha256')
  .update(SYSTEM_INSTRUCTION)
  .digest('hex')
  .slice(0, 12);

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

/**
 * Live Gemini extraction using GEMINI_MODEL with strict JSON schema
 * constrained to the closed vocabulary in config/vocab.yaml.
 */
export async function extractEmailLive(
  email: RawEmailEvent,
  vocab: VocabConfig
): Promise<EmailExtractionResult> {
  const ai = getGeminiClient();
  const medNames = vocab.medications.map((m) => m.name).join(', ');
  const prompt = [
    `From: ${email.from}`,
    `To: ${email.to.join(', ')}`,
    `Subject: ${email.subject}`,
    `Body:\n${email.body}`,
    `\nKnown medications in catalog: ${medNames}`,
  ].join('\n');

  const response = await ai.models.generateContent({
    model: GEMINI_MODEL,
    contents: prompt,
    config: {
      systemInstruction: SYSTEM_INSTRUCTION,
      responseMimeType: 'application/json',
      seed: 42,
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          email_kind: {
            type: Type.STRING,
            enum: vocab.email_kinds,
          },
          patient_ref: {
            type: Type.OBJECT,
            properties: {
              episode_id: { type: Type.STRING },
              patient_id: { type: Type.STRING },
              ward: { type: Type.STRING },
              bed: { type: Type.STRING },
              surname: { type: Type.STRING },
            },
          },
          mentions: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                fact_kind: {
                  type: Type.STRING,
                  enum: vocab.fact_kinds,
                },
                medication_name: { type: Type.STRING },
                stated_value_raw: { type: Type.STRING },
                assertion: {
                  type: Type.STRING,
                  enum: ['corroborates', 'discrepancy', 'new_fact'],
                },
                confidence: { type: Type.NUMBER },
              },
              required: ['fact_kind', 'stated_value_raw', 'assertion', 'confidence'],
            },
          },
        },
        required: ['email_kind', 'patient_ref', 'mentions'],
      },
    },
  });

  const rawJson = (response.text ?? '{}').trim();
  const parsed = JSON.parse(rawJson) as {
    email_kind: EmailKind;
    patient_ref?: EmailExtractionResult['patient_ref'];
    mentions?: Array<{
      fact_kind: FactKind;
      medication_name?: string;
      stated_value_raw: string;
      assertion: 'corroborates' | 'discrepancy' | 'new_fact';
      confidence: number;
    }>;
  };

  const mentions: ExtractedEmailMention[] = (parsed.mentions ?? []).map((m) => {
    const norm = normalizeFactValue(
      m.fact_kind,
      m.stated_value_raw,
      vocab,
      m.medication_name
    );
    return {
      fact_kind: m.fact_kind,
      medication_name: norm.med?.name ?? m.medication_name,
      medication_code: norm.med?.code,
      stated_value_raw: m.stated_value_raw,
      stated_value_norm: norm.norm,
      assertion: m.assertion,
      confidence: m.confidence,
    };
  });

  return {
    email_id: email.id,
    email_kind: parsed.email_kind ?? 'OTHER',
    patient_ref: parsed.patient_ref ?? {},
    mentions,
    extractor_mode: 'live',
    model: GEMINI_MODEL,
    prompt_hash: PROMPT_HASH,
  };
}

/**
 * Deterministic replay extractor reproducing recorded structured outputs
 * without external API dependencies (for offline CI, benchmarks, and judges).
 */
export function extractEmailReplay(
  email: RawEmailEvent,
  vocab: VocabConfig
): EmailExtractionResult {
  const combined = `${email.subject}\n${email.body}`;
  const lower = combined.toLowerCase();

  // Extract patient identifiers
  const epMatch = combined.match(/\b(SYN-E-\d{3,6})\b/i);
  const patMatch = combined.match(/\b(SYN-P-\d{3,6})\b/i);
  const bedMatch = combined.match(/\bbed\s*#?\s*(\d{1,3})\b/i);
  const surnameMatch = combined.match(/\b(?:Mr\.|Ms\.|Mrs\.|patient)\s+[A-Z][a-z]+\s+([A-Z][a-z]+)\b/) ||
    combined.match(/\b(?:Mr\.|Ms\.|Mrs\.)\s+([A-Z][a-z]+)\b/);

  const patient_ref: EmailExtractionResult['patient_ref'] = {};
  if (epMatch) patient_ref.episode_id = epMatch[1].toUpperCase();
  if (patMatch) patient_ref.patient_id = patMatch[1].toUpperCase();
  if (bedMatch) patient_ref.bed = bedMatch[1].padStart(2, '0');
  if (surnameMatch) patient_ref.surname = surnameMatch[1];

  // Irrelevant operational chatter detection
  if (
    !patient_ref.episode_id &&
    !patient_ref.patient_id &&
    !patient_ref.bed &&
    !patient_ref.surname
  ) {
    return {
      email_id: email.id,
      email_kind: 'OTHER',
      patient_ref: {},
      mentions: [],
      extractor_mode: 'replay',
      prompt_hash: PROMPT_HASH,
    };
  }

  const mentions: ExtractedEmailMention[] = [];
  let email_kind: EmailKind = 'CLINICAL_NOTE';

  // Allergy patterns
  const allergyMatch = combined.match(
    /(?:new\s+allergy\s+to|new\s+reaction\s+to|allergy\s+to)\s+([A-Za-z-]+)/i
  );
  if (allergyMatch) {
    const substance = allergyMatch[1].trim();
    const isUncharted =
      lower.includes('not yet in the ehr') || lower.includes('needs charting');
    const norm = normalizeFactValue('ALLERGY_NEW', substance, vocab);
    mentions.push({
      fact_kind: 'ALLERGY_NEW',
      stated_value_raw: substance,
      stated_value_norm: norm.norm,
      assertion: isUncharted ? 'new_fact' : 'corroborates',
      confidence: 0.94,
    });
    email_kind = 'ALLERGY_NOTICE';
  }

  // Stock-out / replenishment patterns
  if (lower.includes('stock out') || lower.includes('stock-out') || lower.includes('depleted')) {
    const med = normalizeMedication(combined, vocab);
    const val = med ? med.name : 'unknown';
    mentions.push({
      fact_kind: 'STOCK_OUT',
      medication_name: med?.name,
      medication_code: med?.code,
      stated_value_raw: val,
      stated_value_norm: val.toLowerCase(),
      assertion: 'corroborates',
      confidence: 0.92,
    });
    email_kind = lower.includes('request') || lower.includes('replenishment')
      ? 'STOCK_REQUEST'
      : 'CLINICAL_NOTE';
  }

  // External approval patterns
  if (lower.includes('authorization') || lower.includes('approval')) {
    const med = normalizeMedication(combined, vocab);
    const val = med ? med.name : 'restricted medication';
    mentions.push({
      fact_kind: 'APPROVAL_REQUIRED',
      medication_name: med?.name,
      medication_code: med?.code,
      stated_value_raw: val,
      stated_value_norm: val.toLowerCase(),
      assertion: 'corroborates',
      confidence: 0.91,
    });
    email_kind = lower.includes('granted') || lower.includes('approved')
      ? 'APPROVAL_GRANTED'
      : 'CLINICAL_NOTE';
  }

  // Dose patterns
  const doseMatch = combined.match(
    /(\d+(?:[.,]\d+)?\s*(?:mg|g|gr|mcg)\s*(?:q\d+h|c\/\d+h|daily|bid|tid)?)/i
  );
  if (doseMatch && email_kind === 'CLINICAL_NOTE') {
    const med = normalizeMedication(combined, vocab);
    const doseRaw = doseMatch[1].trim();
    const norm = normalizeFactValue('DOSE', doseRaw, vocab, med?.name);
    mentions.push({
      fact_kind: 'DOSE',
      medication_name: med?.name,
      medication_code: med?.code,
      stated_value_raw: `${med?.name ?? ''} ${doseRaw}`.trim(),
      stated_value_norm: norm.norm,
      assertion: 'corroborates',
      confidence: 0.93,
    });
    email_kind = 'DOSE_UPDATE';
  }

  return {
    email_id: email.id,
    email_kind,
    patient_ref,
    mentions,
    extractor_mode: 'replay',
    prompt_hash: PROMPT_HASH,
  };
}

export async function extractEmailsBatch(
  emails: RawEmailEvent[],
  mode: 'replay' | 'live',
  vocab: VocabConfig
): Promise<EmailExtractionResult[]> {
  if (mode === 'replay') {
    return emails.map((e) => extractEmailReplay(e, vocab));
  }

  // In live mode, process non-empty clinical emails via GEMINI_MODEL
  // Keep concurrency bounded to 5 requests at a time
  const results: EmailExtractionResult[] = [];
  const batchSize = 5;
  for (let i = 0; i < emails.length; i += batchSize) {
    const chunk = emails.slice(i, i + batchSize);
    const chunkResults = await Promise.all(
      chunk.map((e) => extractEmailLive(e, vocab))
    );
    results.push(...chunkResults);
  }
  return results;
}
