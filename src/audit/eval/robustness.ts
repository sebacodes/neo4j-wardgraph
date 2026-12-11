import { loadVocabConfig } from '../core/config_loader';
import { extractEmailReplay } from '../core/extractor';
import type { FactKind, RawEmailEvent } from '../core/types';

/**
 * Hand-written paraphrases that deliberately do NOT reuse the wording of the
 * synthetic generator. They measure how far the deterministic `replay`
 * extractor generalizes beyond the generator's own templates.
 * (Written by a reviewer after reading the generator; not used for tuning.)
 */
export interface RobustnessCase {
  name: string;
  subject: string;
  body: string;
  expect: FactKind;
}

export const ROBUSTNESS_CASES: RobustnessCase[] = [
  { name: 'Allergy, plain English', subject: 'Heads up - SYN-E-0042', body: 'FYI SYN-E-0042 reacted badly to penicillin overnight, rash on arms. Please flag it.', expect: 'ALLERGY_NEW' },
  { name: 'Allergy, "turned out allergic"', subject: 'Re: bed 12', body: 'Mr. Alvarez in bed 12 turned out to be allergic to amoxicillin. Pharmacy should know.', expect: 'ALLERGY_NEW' },
  { name: 'Allergy, Spanish', subject: 'pcte SYN-E-0042', body: 'Hola, el pcte SYN-E-0042 tiene alergia a penicilina, avisar a farmacia.', expect: 'ALLERGY_NEW' },
  { name: 'Stock-out, "run out of"', subject: 'Supply issue SYN-E-0042', body: 'We have run out of amoxicillin 500 mg on the ward, need more ASAP for SYN-E-0042.', expect: 'STOCK_OUT' },
  { name: 'Stock-out, "none left"', subject: 'SYN-E-0042 ceftriaxone', body: 'There is none left of ceftriaxone in the ward cabinet for SYN-E-0042.', expect: 'STOCK_OUT' },
  { name: 'Approval, "signed off"', subject: 'SYN-E-0042 drug', body: 'The regional health service signed off on the restricted antibiotic for SYN-E-0042.', expect: 'APPROVAL_REQUIRED' },
  { name: 'Dose, spelled out', subject: 'SYN-E-0042 update', body: 'Dr. changed SYN-E-0042 to amoxicillin five hundred milligrams every eight hours.', expect: 'DOSE' },
  { name: 'Dose, "1 g" wording', subject: 'SYN-E-0042 order', body: 'New order for SYN-E-0042: levofloxacin one gram once daily.', expect: 'DOSE' },
];

export function runRobustnessCheck() {
  const vocab = loadVocabConfig();
  const rows = ROBUSTNESS_CASES.map((c, i) => {
    const email: RawEmailEvent = {
      source: 'files',
      id: `ROBUST-${i}`,
      thread_id: 'THR-ROBUST',
      sent_at: 0,
      from: 'a@synthetic-hospital.example',
      to: ['b@synthetic-hospital.example'],
      subject: c.subject,
      body: c.body,
      participants: [],
    };
    const r = extractEmailReplay(email, vocab);
    const got = r.mentions.map((m) => m.fact_kind);
    return { ...c, got, passed: got.includes(c.expect) };
  });
  return { total: rows.length, passed: rows.filter((r) => r.passed).length, rows };
}
