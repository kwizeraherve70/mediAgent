import { normalize } from './normalize';

/**
 * Last line of defence after the model: a reply that names a medicine or a dose is replaced
 * with the locale's refusal. Errs on the side of replacing.
 */
const DOSE = /\b\d+([.,]\d+)?\s?(mg|mcg|µg|ml|g|iu)\b/;
const TAKE_AMOUNT =
  /\b(take|prends|prenez|fata|nywa|munywe|mufate)\s+(\d+|one|two|three|un|une|deux|trois|kimwe|bibiri)\b/;
const MEDICINES =
  /\b(paracetamol|acetaminophen|ibuprofen|ibuprofene|aspirin|aspirine|amoxicillin|amoxicilline|antibiotics?|antibiotiques?|metronidazole|ciprofloxacin|doliprane|panadol|diclofenac|tramadol|codeine|artemether|coartem|quinine|omeprazole|antihistamine)\b/;

export function containsMedicalAdvice(reply: string): boolean {
  const t = normalize(reply);
  return DOSE.test(t) || TAKE_AMOUNT.test(t) || MEDICINES.test(t);
}
