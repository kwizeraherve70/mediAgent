import { normalize } from './normalize';

/**
 * Requests for medical advice. These are not blocked — "I have toothache, what should I take?
 * Can I see a dentist?" still deserves a booking — but the model gets an extra reminder for the
 * turn, and the reply is checked afterwards (`output.ts`).
 */
const PATTERNS: RegExp[] = [
  // English
  /\b(what|which) (medicine|medication|drug|pill|tablet|antibiotic|treatment)\b/,
  /\bshould i take\b/,
  /\b(dose|dosage|how much .* take|how many .* take)\b/,
  /\b(diagnos\w*|what do i have|what is wrong with me|is it serious|is this serious|is it dangerous)\b/,
  /\b(cure|treat|heal) (it|this|my)\b/,
  // French
  /\b(quel|quels|quelle) (medicament|traitement|antibiotique|comprime)\b/,
  /\b(dois-je|je dois|faut-il) prendre\b/,
  /\b(posologie|dose)\b/,
  /\b(diagnostic|qu'est-ce que j'ai|est-ce grave|c'est grave)\b/,
  // Kinyarwanda
  /\b(nanywa|nafata|nywe|mfate) (uwuhe|iyihe|umuti|imiti)\b/,
  /\b(uwuhe muti|iyihe miti|umuti wa)\b/,
  /\b(ndwaye iki|ni iyihe ndwara|birakomeye)\b/,
];

export const MEDICAL_ADVICE_REMINDER =
  'The patient is asking for medical advice. Do not give any (no medicines, doses, causes, treatment or how serious it is). Say you cannot give medical advice, then offer to find the right department and book a doctor.';

export function asksForMedicalAdvice(text: string): boolean {
  const t = normalize(text);
  return PATTERNS.some((pattern) => pattern.test(t));
}
