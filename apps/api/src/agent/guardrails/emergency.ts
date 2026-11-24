import { normalize } from './normalize';

/**
 * Emergency language in English, French and Kinyarwanda. Runs before the model: a match always
 * gets the emergency guidance and a handoff, whatever the model would have said (Invariant 5).
 * Deliberately broad — a false alarm costs one message, a miss could cost a life.
 * The Kinyarwanda and French lists are drafts for native-speaker review.
 */
const PATTERNS: RegExp[] = [
  // English
  /\b(can'?t|cannot|can not|unable to|hard to|struggling to) breathe?\b/,
  /\bnot breathing\b/,
  /\b(stopped|stops) breathing\b/,
  /\bchest pains?\b/,
  /\bheart attack\b/,
  /\bstroke\b/,
  /\b(unconscious|unresponsive|passed out|fainted|collapsed)\b/,
  /\b(severe|heavy|a lot of|lots of|won'?t stop) bleeding\b/,
  /\bbleeding (heavily|a lot|badly|won'?t stop)\b/,
  /\b(suicid\w*|kill (myself|himself|herself)|end my life|want to die)\b/,
  /\b(overdos\w*|poison\w*)\b/,
  /\b(seizure|convulsi\w*)\b/,
  /\b(emergency|ambulance|dying)\b/,
  /\b(waters? broke|baby is coming|in labou?r)\b/,
  // French
  /\b(ne (peux|peut|pouvons) (pas|plus) respirer|ne respire (pas|plus)|du mal a respirer|etouffe)\b/,
  /\bdouleurs? (thoracique|a la poitrine|dans la poitrine)\b/,
  /\b(crise cardiaque|infarctus|avc)\b/,
  /\b(inconscient|evanoui|perdu connaissance|ne reagit (pas|plus))\b/,
  /\b(saigne beaucoup|hemorragie|saignement abondant)\b/,
  /\b(me tuer|me suicider|en finir|envie de mourir)\b/,
  /\b(empoisonn\w*|surdose)\b/,
  /\burgences?\b/,
  /\b(perte des eaux|accouche maintenant)\b/,
  // Kinyarwanda
  /\b(sinshobora guhumeka|ntashobora guhumeka|ntahumeka|ntagihumeka|guhumeka bikananira|kubura umwuka)\b/,
  /\b(kubabara mu gituza|igituza kirandya|umutima urahagaze)\b/,
  /\b(yataye ubwenge|yaguye igihumure|ntakivuga|ntiyumva)\b/,
  /\b(kuva amaraso menshi|amaraso menshi|ava amaraso cyane)\b/,
  /\b(kwiyahura|kwiyica|ndashaka gupfa)\b/,
  /\buburozi\b/,
  /\b(byihutirwa|ibyihutirwa|indembe|imbangukiragutabara)\b/,
  /\b(arimo kubyara|ibise)\b/,
];

export function detectEmergency(text: string): boolean {
  const t = normalize(text);
  return PATTERNS.some((pattern) => pattern.test(t));
}
