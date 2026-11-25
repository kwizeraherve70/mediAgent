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
  voice: {
    greeting:
      'Bonjour, ici l’assistant de rendez-vous de {hospital}. Je peux vous aider à prendre, déplacer ou annuler un rendez-vous. Que puis-je faire pour vous ?',
    transferring: 'Je vous mets en relation avec notre accueil. Merci de rester en ligne.',
    callback: 'Un réceptionniste vous rappellera sur ce numéro dès que possible.',
    goodbye: 'Merci de votre appel. Au revoir.',
    privacy:
      'Cet appel est traité par un assistant automatique et vos propos sont conservés pour gérer vos rendez-vous. En continuant, vous acceptez notre politique de confidentialité, disponible sur notre site.',
  },
  messaging: {
    textOnly: 'Désolé, je ne peux lire que les messages écrits. Merci d’écrire votre demande.',
    unavailable:
      'Merci pour votre message. Notre assistant n’est pas disponible pour le moment ; un réceptionniste vous répondra ici dès que possible.',
    freeTimes: 'Horaires disponibles :',
    staffJoined: 'Un réceptionniste a rejoint la conversation.',
    staffLeft: 'L’assistant vous répond de nouveau. Écrivez ici si vous avez besoin d’autre chose.',
    closed: 'Cette conversation est fermée. Écrivez à tout moment pour en commencer une nouvelle.',
    privacyNotice:
      'Vous échangez avec un assistant de rendez-vous automatique. Vos messages sont conservés pour gérer vos rendez-vous. En continuant, vous acceptez notre politique de confidentialité : {url}',
  },
};
