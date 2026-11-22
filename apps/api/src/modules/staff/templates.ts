import type { Locale } from '@mediagent/shared';

/** Staff notification templates. rw/fr are drafts pending native-speaker review. */
const templates = {
  en: {
    inviteSubject: (hospital: string) => `You're invited to ${hospital} on MediAgent AI`,
    inviteText: (hospital: string, link: string) =>
      `You've been added to ${hospital} on MediAgent AI.\n\nOpen this link within 7 days to set your password and sign in:\n${link}`,
    addedSubject: (hospital: string) => `You now have access to ${hospital}`,
    addedText: (hospital: string, link: string) =>
      `You've been added to ${hospital} on MediAgent AI. Sign in with your existing account:\n${link}`,
  },
  rw: {
    inviteSubject: (hospital: string) => `Watumiwe muri ${hospital} kuri MediAgent AI`,
    inviteText: (hospital: string, link: string) =>
      `Wongewe muri ${hospital} kuri MediAgent AI.\n\nFungura iyi link mu minsi 7 kugira ngo ushyireho ijambobanga ryawe kandi winjire:\n${link}`,
    addedSubject: (hospital: string) => `Ubu ushobora kwinjira muri ${hospital}`,
    addedText: (hospital: string, link: string) =>
      `Wongewe muri ${hospital} kuri MediAgent AI. Injira ukoresheje konti yawe isanzwe:\n${link}`,
  },
  fr: {
    inviteSubject: (hospital: string) =>
      `Vous êtes invité(e) à rejoindre ${hospital} sur MediAgent AI`,
    inviteText: (hospital: string, link: string) =>
      `Vous avez été ajouté(e) à ${hospital} sur MediAgent AI.\n\nOuvrez ce lien dans les 7 jours pour définir votre mot de passe et vous connecter :\n${link}`,
    addedSubject: (hospital: string) => `Vous avez maintenant accès à ${hospital}`,
    addedText: (hospital: string, link: string) =>
      `Vous avez été ajouté(e) à ${hospital} sur MediAgent AI. Connectez-vous avec votre compte existant :\n${link}`,
  },
} satisfies Record<Locale, unknown>;

export const staffTemplates = (locale: Locale) => templates[locale];
