import { EMERGENCY_NUMBER, type LocalePack } from './types';

export const en: LocalePack = {
  languageNote: 'Write in clear, simple English.',
  texts: {
    emergency: `This may be an emergency. Please call ${EMERGENCY_NUMBER} now or go to the nearest emergency department. I have alerted our reception team.`,
    medicalRefusal:
      'I can’t give medical advice, such as medicines, doses or treatment. I can book you an appointment with a doctor who can help.',
    fallback:
      'Sorry, something went wrong on my side. Please try again in a moment, or ask to talk to a person.',
    holdNotBooked:
      'Your time is reserved for a few minutes but not booked yet. Shall I book it now?',
    actionDoneFallback:
      'That is done — the details are below. Sorry, I could not finish my reply; write again if you need anything else.',
  },
};
