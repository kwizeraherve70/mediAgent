import { describe, expect, it } from 'vitest';

import { NotificationKind } from '@mediagent/db';
import { LOCALES } from '@mediagent/shared';

import { formatWhen, renderNotification, type MessageContext } from './templates';

const context: MessageContext = {
  hospital: 'CityCare',
  doctor: 'Dr. John Doe',
  when: 'Wed 25 Nov, 09:00',
  link: 'http://localhost:3000/en/h/citycare/appointments',
  byHospital: false,
  awaitingApproval: false,
};

describe('notification templates', () => {
  it('has every kind in every locale, naming the hospital, doctor, and time', () => {
    for (const locale of LOCALES) {
      for (const kind of Object.values(NotificationKind)) {
        const { subject, text } = renderNotification(kind, locale, context);
        expect(subject.length).toBeGreaterThan(0);
        expect(text).toContain('CityCare');
        expect(text).toContain('Dr. John Doe');
        expect(text).toContain('Wed 25 Nov, 09:00');
      }
    }
  });

  it('says who cancelled', () => {
    expect(renderNotification('BOOKING_CANCELLED', 'en', context).text).not.toContain('sorry');
    expect(
      renderNotification('BOOKING_CANCELLED', 'en', { ...context, byHospital: true }).text,
    ).toContain('We are sorry');
  });

  it('formats times in the hospital timezone with a 24-hour clock', () => {
    const date = new Date('2026-11-25T07:00:00Z');
    expect(formatWhen(date, 'en', 'Africa/Kigali')).toBe('Wed 25 Nov, 09:00');
    expect(formatWhen(date, 'fr', 'Africa/Kigali')).toContain('09:00');
    expect(formatWhen(date, 'rw', 'Africa/Kigali')).toContain('09:00');
  });
});
