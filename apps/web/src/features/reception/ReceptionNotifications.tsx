'use client';

import { NotificationsLog } from '@/features/notifications/NotificationsLog';

import { DeskPage } from './DeskPage';

export function ReceptionNotifications() {
  return (
    <DeskPage section="notifications">
      {(timeZone) => <NotificationsLog timeZone={timeZone} />}
    </DeskPage>
  );
}
