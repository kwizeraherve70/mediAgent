import type { NotificationKind } from '@mediagent/db';
import type { Locale } from '@mediagent/shared';

/**
 * Patient notification templates, one set per locale (Invariant: no hardcoded user-facing text).
 * rw and fr are drafts until reviewed by a native speaker (see progress-tracker.md).
 *
 * Data minimisation: messages name the hospital, doctor, and time, never the department or reason
 * for the visit, because email is often read on shared devices and previews show it.
 */
export interface MessageContext {
  hospital: string;
  doctor: string;
  /** Already formatted in the hospital timezone and the patient's locale. */
  when: string;
  /** Where the patient manages their appointments. */
  link: string;
  /** Cancelled by the hospital rather than by the patient. */
  byHospital: boolean;
  /** A rescheduled appointment that waits for the doctor's approval. */
  awaitingApproval: boolean;
}

export interface RenderedMessage {
  subject: string;
  text: string;
}

type Templates = Record<NotificationKind, (c: MessageContext) => RenderedMessage>;

const en: Templates = {
  BOOKING_CONFIRMED: (c) => ({
    subject: `Appointment confirmed — ${c.hospital}`,
    text: `${c.hospital}: your appointment with ${c.doctor} is confirmed for ${c.when}. Change or cancel: ${c.link}`,
  }),
  BOOKING_REQUESTED: (c) => ({
    subject: `Appointment requested — ${c.hospital}`,
    text: `${c.hospital}: we received your request to see ${c.doctor} on ${c.when}. We will message you once the doctor approves it.`,
  }),
  BOOKING_APPROVED: (c) => ({
    subject: `Appointment approved — ${c.hospital}`,
    text: `${c.hospital}: ${c.doctor} approved your appointment on ${c.when}. Change or cancel: ${c.link}`,
  }),
  BOOKING_DECLINED: (c) => ({
    subject: `Appointment request not accepted — ${c.hospital}`,
    text: `${c.hospital}: sorry, your request to see ${c.doctor} on ${c.when} could not be accepted. Book another time: ${c.link}`,
  }),
  BOOKING_CANCELLED: (c) => ({
    subject: `Appointment cancelled — ${c.hospital}`,
    text: c.byHospital
      ? `${c.hospital}: we had to cancel your appointment with ${c.doctor} on ${c.when}. We are sorry. Book another time: ${c.link}`
      : `${c.hospital}: your appointment with ${c.doctor} on ${c.when} is cancelled.`,
  }),
  BOOKING_RESCHEDULED: (c) => ({
    subject: `Appointment moved — ${c.hospital}`,
    text: c.awaitingApproval
      ? `${c.hospital}: your appointment is moved to ${c.when} with ${c.doctor}. It is waiting for the doctor's approval.`
      : `${c.hospital}: your appointment is moved to ${c.when} with ${c.doctor}. Change or cancel: ${c.link}`,
  }),
  REMINDER_24H: (c) => ({
    subject: `Reminder: appointment on ${c.when}`,
    text: `${c.hospital}: reminder, you have an appointment with ${c.doctor} on ${c.when}. Can't come? Change or cancel: ${c.link}`,
  }),
  REMINDER_1H: (c) => ({
    subject: `Your appointment starts soon`,
    text: `${c.hospital}: your appointment with ${c.doctor} starts soon, at ${c.when}. Please arrive a few minutes early.`,
  }),
};

const rw: Templates = {
  BOOKING_CONFIRMED: (c) => ({
    subject: `Gahunda yemejwe — ${c.hospital}`,
    text: `${c.hospital}: gahunda yawe na ${c.doctor} yemejwe ku wa ${c.when}. Kuyihindura cyangwa kuyihagarika: ${c.link}`,
  }),
  BOOKING_REQUESTED: (c) => ({
    subject: `Gusaba gahunda byakiriwe — ${c.hospital}`,
    text: `${c.hospital}: twakiriye icyifuzo cyawe cyo kubonana na ${c.doctor} ku wa ${c.when}. Tuzakwandikira muganga namara kucyemeza.`,
  }),
  BOOKING_APPROVED: (c) => ({
    subject: `Gahunda yemejwe na muganga — ${c.hospital}`,
    text: `${c.hospital}: ${c.doctor} yemeje gahunda yawe yo ku wa ${c.when}. Kuyihindura cyangwa kuyihagarika: ${c.link}`,
  }),
  BOOKING_DECLINED: (c) => ({
    subject: `Gusaba gahunda ntibyemewe — ${c.hospital}`,
    text: `${c.hospital}: tubabarire, icyifuzo cyawe cyo kubonana na ${c.doctor} ku wa ${c.when} nticyemewe. Hitamo ikindi gihe: ${c.link}`,
  }),
  BOOKING_CANCELLED: (c) => ({
    subject: `Gahunda yahagaritswe — ${c.hospital}`,
    text: c.byHospital
      ? `${c.hospital}: byabaye ngombwa ko duhagarika gahunda yawe na ${c.doctor} yo ku wa ${c.when}. Tubabarire. Hitamo ikindi gihe: ${c.link}`
      : `${c.hospital}: gahunda yawe na ${c.doctor} yo ku wa ${c.when} yahagaritswe.`,
  }),
  BOOKING_RESCHEDULED: (c) => ({
    subject: `Gahunda yimuwe — ${c.hospital}`,
    text: c.awaitingApproval
      ? `${c.hospital}: gahunda yawe yimuriwe ku wa ${c.when} na ${c.doctor}. Itegereje kwemezwa na muganga.`
      : `${c.hospital}: gahunda yawe yimuriwe ku wa ${c.when} na ${c.doctor}. Kuyihindura cyangwa kuyihagarika: ${c.link}`,
  }),
  REMINDER_24H: (c) => ({
    subject: `Kwibutsa: gahunda yo ku wa ${c.when}`,
    text: `${c.hospital}: turakwibutsa ko ufite gahunda na ${c.doctor} ku wa ${c.when}. Ntuzaboneka? Yihindure cyangwa uyihagarike: ${c.link}`,
  }),
  REMINDER_1H: (c) => ({
    subject: `Gahunda yawe iregereje`,
    text: `${c.hospital}: gahunda yawe na ${c.doctor} iregereje, saa ${c.when}. Uze iminota mike mbere.`,
  }),
};

const fr: Templates = {
  BOOKING_CONFIRMED: (c) => ({
    subject: `Rendez-vous confirmé — ${c.hospital}`,
    text: `${c.hospital} : votre rendez-vous avec ${c.doctor} est confirmé pour le ${c.when}. Modifier ou annuler : ${c.link}`,
  }),
  BOOKING_REQUESTED: (c) => ({
    subject: `Demande de rendez-vous reçue — ${c.hospital}`,
    text: `${c.hospital} : nous avons reçu votre demande de rendez-vous avec ${c.doctor} le ${c.when}. Nous vous écrirons dès que le médecin l'aura acceptée.`,
  }),
  BOOKING_APPROVED: (c) => ({
    subject: `Rendez-vous accepté — ${c.hospital}`,
    text: `${c.hospital} : ${c.doctor} a accepté votre rendez-vous du ${c.when}. Modifier ou annuler : ${c.link}`,
  }),
  BOOKING_DECLINED: (c) => ({
    subject: `Demande de rendez-vous refusée — ${c.hospital}`,
    text: `${c.hospital} : désolé, votre demande de rendez-vous avec ${c.doctor} le ${c.when} n'a pas pu être acceptée. Choisissez un autre créneau : ${c.link}`,
  }),
  BOOKING_CANCELLED: (c) => ({
    subject: `Rendez-vous annulé — ${c.hospital}`,
    text: c.byHospital
      ? `${c.hospital} : nous avons dû annuler votre rendez-vous avec ${c.doctor} du ${c.when}. Toutes nos excuses. Choisissez un autre créneau : ${c.link}`
      : `${c.hospital} : votre rendez-vous avec ${c.doctor} du ${c.when} est annulé.`,
  }),
  BOOKING_RESCHEDULED: (c) => ({
    subject: `Rendez-vous déplacé — ${c.hospital}`,
    text: c.awaitingApproval
      ? `${c.hospital} : votre rendez-vous est déplacé au ${c.when} avec ${c.doctor}. Il attend l'accord du médecin.`
      : `${c.hospital} : votre rendez-vous est déplacé au ${c.when} avec ${c.doctor}. Modifier ou annuler : ${c.link}`,
  }),
  REMINDER_24H: (c) => ({
    subject: `Rappel : rendez-vous le ${c.when}`,
    text: `${c.hospital} : rappel, vous avez rendez-vous avec ${c.doctor} le ${c.when}. Empêché ? Modifier ou annuler : ${c.link}`,
  }),
  REMINDER_1H: (c) => ({
    subject: `Votre rendez-vous approche`,
    text: `${c.hospital} : votre rendez-vous avec ${c.doctor} commence bientôt, à ${c.when}. Merci d'arriver quelques minutes en avance.`,
  }),
};

const templates: Record<Locale, Templates> = { en, rw, fr };

const INTL_LOCALE: Record<Locale, string> = { en: 'en-GB', rw: 'rw-RW', fr: 'fr-FR' };

/** "Wed 25 Nov, 09:00" in the hospital's timezone — 24-hour clock, as used in Rwanda. */
export function formatWhen(date: Date, locale: Locale, timeZone: string): string {
  return new Intl.DateTimeFormat(INTL_LOCALE[locale], {
    timeZone,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(date);
}

export function renderNotification(
  kind: NotificationKind,
  locale: Locale,
  context: MessageContext,
): RenderedMessage {
  return templates[locale][kind](context);
}
