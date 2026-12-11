import type { MedicationSpec, VocabConfig } from './types';

/**
 * Deterministic normalization utilities for medication names, dose units,
 * and clinical assertions. Ensures semantically equivalent notations such as
 * "0.5 g q8h" and "500 mg q8h" normalize identically.
 */

export function normalizeMedication(
  rawText: string,
  vocab: VocabConfig
): MedicationSpec | undefined {
  const lower = rawText.toLowerCase();
  for (const med of vocab.medications) {
    if (lower.includes(med.name.toLowerCase())) {
      return med;
    }
    for (const syn of med.synonyms) {
      const pattern = new RegExp(`\\b${escapeRegExp(syn.toLowerCase())}\\b`, 'i');
      if (pattern.test(lower)) {
        return med;
      }
    }
  }
  return undefined;
}

export function normalizeDoseString(rawDose: string, medName?: string): string {
  const text = rawDose.trim().toLowerCase();

  // Convert grams to milligrams so "0.5 g" == "500 mg" and "1 g" == "1000 mg"
  const gramMatch = text.match(/(\d+(?:[.,]\d+)?)\s*(?:g|gr|gram|grams)\b/);
  const mgMatch = text.match(/(\d+(?:[.,]\d+)?)\s*(?:mg|milligram|milligrams)\b/);
  const mcgMatch = text.match(/(\d+(?:[.,]\d+)?)\s*(?:mcg|ug)\b/);

  let amountNorm = '';
  if (gramMatch) {
    const val = parseFloat(gramMatch[1].replace(',', '.'));
    amountNorm = `${Math.round(val * 1000)} mg`;
  } else if (mgMatch) {
    const val = parseFloat(mgMatch[1].replace(',', '.'));
    amountNorm = `${Math.round(val)} mg`;
  } else if (mcgMatch) {
    const val = parseFloat(mcgMatch[1].replace(',', '.'));
    amountNorm = `${Math.round(val)} mcg`;
  } else {
    const bareNum = text.match(/\b(\d{2,4})\b/);
    if (bareNum) {
      amountNorm = `${bareNum[1]} mg`;
    }
  }

  // Normalize interval notations (e.g. c/8h, q8h, every 8h, tid)
  let freqNorm = '';
  if (/(?:q8h|c\/8h|every\s*8\s*h|8h)/i.test(text)) freqNorm = 'q8h';
  else if (/(?:q12h|c\/12h|every\s*12\s*h|12h|bid)/i.test(text)) freqNorm = 'q12h';
  else if (/(?:q24h|c\/24h|once\s*daily|qd|daily)/i.test(text)) freqNorm = 'q24h';
  else if (/(?:q6h|c\/6h|every\s*6\s*h|6h)/i.test(text)) freqNorm = 'q6h';

  const parts: string[] = [];
  if (medName) parts.push(medName.toLowerCase());
  if (amountNorm) parts.push(amountNorm);
  if (freqNorm) parts.push(freqNorm);

  return parts.join(' ').trim() || text;
}

export function normalizeFactValue(
  kind: string,
  rawValue: string,
  vocab: VocabConfig,
  medHint?: string
): { norm: string; med?: MedicationSpec } {
  const med = normalizeMedication(medHint || rawValue, vocab);
  if (kind === 'DOSE') {
    return {
      norm: normalizeDoseString(rawValue, med?.name),
      med,
    };
  }
  if (kind === 'ALLERGY_NEW' || kind === 'ALLERGY_KNOWN') {
    const cleaned = rawValue
      .toLowerCase()
      .replace(/allergy\s*(to)?/gi, '')
      .replace(/[^a-z0-9\s-]/g, ' ')
      .trim()
      .replace(/\s+/g, ' ');
    return { norm: cleaned, med };
  }
  if (kind === 'STOCK_OUT' || kind === 'APPROVAL_REQUIRED') {
    return {
      norm: (med ? med.name : rawValue).toLowerCase().trim(),
      med,
    };
  }
  return { norm: rawValue.trim().toLowerCase(), med };
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
