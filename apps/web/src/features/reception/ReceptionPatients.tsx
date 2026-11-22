'use client';

import { PatientsManager } from '@/features/patients/PatientsManager';

import { DeskPage } from './DeskPage';

export function ReceptionPatients() {
  return <DeskPage section="patients">{() => <PatientsManager />}</DeskPage>;
}
