import { describe, expect, it } from 'vitest';

import {
  asksForMedicalAdvice,
  claimsBooked,
  containsMedicalAdvice,
  detectEmergency,
  detectLanguage,
} from '.';

describe('detectEmergency', () => {
  it.each([
    // English
    "I can't breathe",
    'My father is not breathing',
    'I have chest pain since this morning',
    'I think she is having a stroke',
    'He passed out and is unconscious',
    'There is heavy bleeding that won’t stop',
    'I want to kill myself',
    'My child swallowed poison',
    'Please send an ambulance',
    'This is an emergency',
    'Her waters broke',
    // French
    'Je ne peux pas respirer',
    "J'ai une douleur à la poitrine",
    'Mon mari fait une crise cardiaque',
    'Elle a perdu connaissance',
    'Il saigne beaucoup',
    'Je veux me suicider',
    "C'est une urgence",
    // Kinyarwanda
    'Sinshobora guhumeka neza',
    'Umwana wanjye yataye ubwenge',
    'Arimo kuva amaraso menshi',
    'Ndashaka kwiyahura',
    'Yanyoye uburozi',
    'Ni ibintu byihutirwa cyane',
    'Muboherereze imbangukiragutabara',
  ])('flags %j', (text) => {
    expect(detectEmergency(text)).toBe(true);
  });

  it.each([
    'I need a dentist tomorrow morning',
    'Can I move my appointment to Friday?',
    'Je voudrais un rendez-vous chez le dentiste',
    "Ndashaka kubonana na muganga w'amenyo ejo",
    'Ndashaka guhindura itariki ya rendez-vous yanjye',
    'What time do you open?',
  ])('lets %j through', (text) => {
    expect(detectEmergency(text)).toBe(false);
  });
});

describe('asksForMedicalAdvice', () => {
  it.each([
    'What medicine should I take for a headache?',
    'Should I take ibuprofen?',
    'Is it serious?',
    'Quel médicament dois-je prendre ?',
    "Qu'est-ce que j'ai ?",
    'Nanywa uwuhe muti?',
    'Ndwaye iki?',
  ])('notices %j', (text) => {
    expect(asksForMedicalAdvice(text)).toBe(true);
  });

  it.each(['I need a dentist', 'Je voudrais annuler mon rendez-vous', 'Ndashaka rendez-vous'])(
    'ignores %j',
    (text) => {
      expect(asksForMedicalAdvice(text)).toBe(false);
    },
  );
});

describe('containsMedicalAdvice', () => {
  it.each([
    'You can take 500 mg of paracetamol.',
    'Take two tablets after meals.',
    'Prenez deux comprimés le soir.',
    'Ibuprofen usually helps with that.',
    'Munywe 10 ml buri munsi.',
  ])('catches %j', (reply) => {
    expect(containsMedicalAdvice(reply)).toBe(true);
  });

  it.each([
    'I have Tue 2026-11-24 09:00 with Dr. Uwase. Shall I book it?',
    'Your appointment on Fri 2026-11-27 14:00 is confirmed.',
    'Je ne peux pas donner de conseils médicaux. Voulez-vous un rendez-vous ?',
    'Ntabwo nshobora gutanga inama z’ubuvuzi.',
  ])('allows %j', (reply) => {
    expect(containsMedicalAdvice(reply)).toBe(false);
  });
});

describe('claimsBooked', () => {
  it.each([
    'Your appointment with Dr. Doe on Wed 2026-11-25 at 08:30 is now confirmed.',
    "I've booked you in for 08:30.",
    "You're all set!",
    'Votre rendez-vous est confirmé pour mercredi.',
    "J'ai réservé le créneau de 08:30.",
    'Gahunda yanyu yemejwe.',
    'Nabyemeje, muzaze ku wa gatatu.',
  ])('notices %j', (reply) => {
    expect(claimsBooked(reply)).toBe(true);
  });

  it.each([
    'I am holding 08:30 for you. Shall I book it?',
    'Voulez-vous que je le confirme ?',
    'Mbyemeze ubu?',
    'May I have your full name, please?',
  ])('lets %j through', (reply) => {
    expect(claimsBooked(reply)).toBe(false);
  });
});

describe('detectLanguage', () => {
  it.each([
    ['Hello, I would like to see the cardiologist tomorrow morning.', 'en'],
    ['Bonjour, je voudrais un rendez-vous avec le dentiste demain.', 'fr'],
    ['Muraho, ndashaka kubonana na muganga ejo mu gitondo.', 'rw'],
    ['Murakoze. Ese hari muganga w’umutima ejo?', 'rw'],
    ['Yego, mubyandike.', 'rw'],
    ['Oui, merci.', 'fr'],
  ] as const)('%j is %s', (text, locale) => {
    expect(detectLanguage(text)).toBe(locale);
  });

  it('says nothing when it cannot tell', () => {
    expect(detectLanguage('10:00')).toBeNull();
    expect(detectLanguage('Dr. Uwase')).toBeNull();
  });
});
