import type { Locale } from '@mediagent/db';

import { normalize } from './normalize';

/** Common words of each language in short booking messages. Drafts for native-speaker review. */
const WORDS: Record<Locale, string[]> = {
  rw: [
    'muraho',
    'mwaramutse',
    'mwiriwe',
    'murakoze',
    'ndashaka',
    'nshaka',
    'ejo',
    'uyu',
    'munsi',
    'muganga',
    'gahunda',
    'umwana',
    'wanjye',
    'yanjye',
    'yego',
    'oya',
    'ese',
    'hari',
    'ndabona',
    'kubonana',
    'amasaha',
    'ibitaro',
    'mbabarira',
    'neza',
    'cyane',
    'umutima',
    'amenyo',
    'iryinyo',
    'mfite',
    'nanywa',
    'umuti',
    'mfasha',
    'mfashe',
    'sinshobora',
    'mubyandike',
    'gufata',
    'kwa',
    'ndwaye',
    'nifuza',
    'mwamfasha',
    'gusiba',
    'guhindura',
    'mu',
    'gitondo',
    'nimugoroba',
  ],
  fr: [
    'bonjour',
    'bonsoir',
    'merci',
    'je',
    'vous',
    'voudrais',
    'veux',
    'rendez-vous',
    'demain',
    'oui',
    'non',
    'avec',
    'pour',
    'mon',
    'ma',
    'mes',
    'medecin',
    'dentiste',
    'est-ce',
    "s'il",
    'plait',
    'matin',
    'apres-midi',
    'annuler',
    'deplacer',
    'aujourd',
    'libre',
    'besoin',
    'enfant',
    "c'est",
  ],
  en: [
    'hello',
    'hi',
    'please',
    'would',
    'like',
    'tomorrow',
    'appointment',
    'doctor',
    'yes',
    'my',
    'can',
    'with',
    'the',
    'need',
    'want',
    'book',
    'cancel',
    'move',
    'morning',
    'afternoon',
    'thanks',
    'thank',
    'today',
    'child',
    'what',
    'when',
    'is',
    'are',
    'i',
  ],
};
const LEXICON = new Map<string, Locale[]>();
for (const [locale, words] of Object.entries(WORDS) as [Locale, string[]][]) {
  for (const word of words) LEXICON.set(word, [...(LEXICON.get(word) ?? []), locale]);
}

/**
 * The language of a patient message, or null when it is too short or mixed to tell. Used to
 * remind the model to answer in it, and to pick the language of fixed texts.
 */
export function detectLanguage(text: string): Locale | null {
  const score: Record<Locale, number> = { en: 0, rw: 0, fr: 0 };
  for (const token of normalize(text).split(/[^a-z'-]+/)) {
    for (const locale of LEXICON.get(token) ?? []) score[locale] += 1;
  }
  const ranked = (Object.entries(score) as [Locale, number][]).sort((a, b) => b[1] - a[1]);
  const [best, second] = ranked;
  return best && best[1] > 0 && best[1] > (second?.[1] ?? 0) ? best[0] : null;
}
