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
  voice: {
    greeting:
      'Hello, this is the appointment assistant of {hospital}. I can help you book, move or cancel an appointment. How can I help?',
    transferring: 'I am connecting you to our reception now. Please stay on the line.',
    callback: 'A receptionist will call you back on this number as soon as possible.',
    goodbye: 'Thank you for calling. Goodbye.',
    privacy:
      'This call is handled by an automated assistant, and what you say is stored to manage your appointments. By continuing, you agree to our privacy notice, which is on our website.',
  },
  messaging: {
    textOnly: 'Sorry, I can only read text messages. Please write your request.',
    unavailable:
      'Thank you for your message. Our assistant is not available right now; a receptionist will reply here as soon as possible.',
    freeTimes: 'Free times:',
    staffJoined: 'A receptionist has joined this chat.',
    staffLeft: 'The assistant is answering again. Write here if you need anything else.',
    closed: 'This chat is closed. Write again any time to start a new one.',
    privacyNotice:
      'You are chatting with an automated appointment assistant. Your messages are stored to manage your appointments. By continuing, you agree to our privacy notice: {url}',
  },
};
