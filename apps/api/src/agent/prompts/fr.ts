import { EMERGENCY_NUMBER, type LocalePack } from './types';

/** Draft: needs review by a native French speaker. */
export const fr: LocalePack = {
  languageNote: 'Écris en français simple et poli (vouvoiement).',
  texts: {
    emergency: `Il s’agit peut-être d’une urgence. Appelez le ${EMERGENCY_NUMBER} maintenant ou rendez-vous aux urgences les plus proches. J’ai prévenu notre équipe d’accueil.`,
    medicalRefusal:
      'Je ne peux pas donner de conseils médicaux, comme des médicaments, des doses ou un traitement. Je peux vous prendre un rendez-vous avec un médecin.',
    fallback:
      'Désolé, un problème est survenu de mon côté. Réessayez dans un instant, ou demandez à parler à une personne.',
    holdNotBooked:
      'Votre créneau est réservé quelques minutes mais pas encore confirmé. Voulez-vous que je le confirme maintenant ?',
    actionDoneFallback:
      'C’est fait — les détails sont ci-dessous. Désolé, je n’ai pas pu terminer ma réponse ; écrivez-moi si vous avez besoin d’autre chose.',
  },
};
