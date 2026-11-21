import type { Locale } from '@mediagent/shared';

/**
 * Per-locale message templates for auth notifications (Invariant 8: no hardcoded user-facing text).
 * rw and fr are drafts until reviewed by a native speaker (see progress-tracker.md).
 * Phase 5 moves all notification templates into the notifications module.
 */
const templates = {
  en: {
    otpSms: (code: string, hospital: string) =>
      `${code} is your ${hospital} login code. It expires in 5 minutes. Do not share it with anyone.`,
    resetSubject: 'Reset your MediAgent AI password',
    resetText: (link: string) =>
      `We received a request to reset your password.\n\nOpen this link within 30 minutes to choose a new one:\n${link}\n\nIf you didn't ask for this, you can ignore this email.`,
    verifySubject: 'Confirm your MediAgent AI email address',
    verifyText: (link: string) =>
      `Please confirm your email address by opening this link within 24 hours:\n${link}`,
  },
  rw: {
    otpSms: (code: string, hospital: string) =>
      `${code} ni kode yawe yo kwinjira muri ${hospital}. Izarangira mu minota 5. Ntuyisangize undi muntu.`,
    resetSubject: 'Hindura ijambobanga rya MediAgent AI',
    resetText: (link: string) =>
      `Twakiriye icyifuzo cyo guhindura ijambobanga ryawe.\n\nFungura iyi link mu minota 30 kugira ngo uhitemo irindi:\n${link}\n\nNiba atari wowe wabisabye, wirengagize iyi imeli.`,
    verifySubject: 'Emeza aderesi ya imeli yawe kuri MediAgent AI',
    verifyText: (link: string) =>
      `Emeza aderesi ya imeli yawe ufungura iyi link mu masaha 24:\n${link}`,
  },
  fr: {
    otpSms: (code: string, hospital: string) =>
      `${code} est votre code de connexion ${hospital}. Il expire dans 5 minutes. Ne le partagez avec personne.`,
    resetSubject: 'Réinitialisez votre mot de passe MediAgent AI',
    resetText: (link: string) =>
      `Nous avons reçu une demande de réinitialisation de votre mot de passe.\n\nOuvrez ce lien dans les 30 minutes pour en choisir un nouveau :\n${link}\n\nSi vous n'êtes pas à l'origine de cette demande, ignorez cet e-mail.`,
    verifySubject: 'Confirmez votre adresse e-mail MediAgent AI',
    verifyText: (link: string) =>
      `Veuillez confirmer votre adresse e-mail en ouvrant ce lien dans les 24 heures :\n${link}`,
  },
} satisfies Record<Locale, unknown>;

export function authTemplates(locale: Locale) {
  return templates[locale];
}
