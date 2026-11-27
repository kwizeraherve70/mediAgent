import type { Locale } from '@mediagent/shared';

/** Billing emails to hospital admins. rw/fr are drafts pending native-speaker review. */
const templates = {
  en: {
    endingSoonSubject: (h: string) => `${h}: your MediAgent subscription ends soon`,
    endingSoonText: (h: string, end: string, link: string) =>
      `The MediAgent subscription for ${h} ends on ${end}.\n\nSubscribe with a card to keep the booking assistant running:\n${link}`,
    graceSubject: (h: string) => `${h}: your MediAgent subscription has ended`,
    graceText: (h: string, pause: string, link: string) =>
      `The MediAgent subscription for ${h} has ended. Everything keeps working until ${pause}; after that the booking assistant and online booking are paused (your staff keep full access).\n\nIf your card was declined, update it or pay here:\n${link}`,
    pausedSubject: (h: string) => `${h}: the booking assistant is paused`,
    pausedText: (h: string, link: string) =>
      `The booking assistant and online booking for ${h} are paused because the subscription was not renewed. Patients are asked to call the hospital. Existing appointments and reminders continue.\n\nPay to switch them back on straight away:\n${link}`,
    receiptSubject: (h: string) => `${h}: payment received`,
    receiptText: (h: string, amount: string, plan: string, until: string) =>
      `Thank you. We received ${amount} for ${h} (${plan} plan). The subscription now runs until ${until}.`,
  },
  fr: {
    endingSoonSubject: (h: string) => `${h} : votre abonnement MediAgent se termine bientôt`,
    endingSoonText: (h: string, end: string, link: string) =>
      `L’abonnement MediAgent de ${h} se termine le ${end}.\n\nAbonnez-vous par carte bancaire pour garder l’assistant de rendez-vous actif :\n${link}`,
    graceSubject: (h: string) => `${h} : votre abonnement MediAgent est terminé`,
    graceText: (h: string, pause: string, link: string) =>
      `L’abonnement MediAgent de ${h} est terminé. Tout fonctionne jusqu’au ${pause} ; ensuite l’assistant et la réservation en ligne sont suspendus (votre personnel garde un accès complet).\n\nSi votre carte a été refusée, mettez-la à jour ou payez ici :\n${link}`,
    pausedSubject: (h: string) => `${h} : l’assistant de rendez-vous est suspendu`,
    pausedText: (h: string, link: string) =>
      `L’assistant et la réservation en ligne de ${h} sont suspendus car l’abonnement n’a pas été renouvelé. Les patients sont invités à appeler l’hôpital. Les rendez-vous existants et les rappels continuent.\n\nPayez pour les réactiver immédiatement :\n${link}`,
    receiptSubject: (h: string) => `${h} : paiement reçu`,
    receiptText: (h: string, amount: string, plan: string, until: string) =>
      `Merci. Nous avons reçu ${amount} pour ${h} (formule ${plan}). L’abonnement court désormais jusqu’au ${until}.`,
  },
  rw: {
    endingSoonSubject: (h: string) => `${h}: ifatabuguzi rya MediAgent rirarangira vuba`,
    endingSoonText: (h: string, end: string, link: string) =>
      `Ifatabuguzi rya MediAgent rya ${h} rirarangira ku wa ${end}.\n\nIyandikishe wishyura n’ikarita ya banki kugira ngo umufasha wo gufata gahunda akomeze gukora:\n${link}`,
    graceSubject: (h: string) => `${h}: ifatabuguzi rya MediAgent ryarangiye`,
    graceText: (h: string, pause: string, link: string) =>
      `Ifatabuguzi rya MediAgent rya ${h} ryarangiye. Byose birakomeza gukora kugeza ku wa ${pause}; nyuma yaho umufasha no gufata gahunda kuri internet birahagarikwa (abakozi bakomeza kwinjira byose).\n\nNiba ikarita yawe yanzwe, yivugurure cyangwa wishyure hano:\n${link}`,
    pausedSubject: (h: string) => `${h}: umufasha wo gufata gahunda yahagaritswe`,
    pausedText: (h: string, link: string) =>
      `Umufasha no gufata gahunda kuri internet bya ${h} byahagaritswe kuko ifatabuguzi ritavuguruwe. Abarwayi basabwa guhamagara ibitaro. Gahunda zisanzwe n’ibibutsa birakomeza.\n\nIshyura kugira ngo bisubire gukora ako kanya:\n${link}`,
    receiptSubject: (h: string) => `${h}: ubwishyu bwakiriwe`,
    receiptText: (h: string, amount: string, plan: string, until: string) =>
      `Murakoze. Twakiriye ${amount} bya ${h} (ifatabuguzi rya ${plan}). Ubu rizageza ku wa ${until}.`,
  },
} satisfies Record<Locale, unknown>;

export const billingTemplates = (locale: Locale) => templates[locale];
