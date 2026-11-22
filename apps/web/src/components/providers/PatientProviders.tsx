'use client';

import { QueryClientProvider } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';

import type { PublicHospitalDto } from '@mediagent/shared';

import { PatientSessionProvider } from '@/features/patient-session/PatientSessionProvider';
import { createQueryClient } from '@/lib/api/query-client';

/** Data + patient session providers for a hospital's public pages (/h/[slug]/…). */
export function PatientProviders({
  hospital,
  children,
}: {
  hospital: PublicHospitalDto;
  children: ReactNode;
}) {
  const [queryClient] = useState(createQueryClient);
  return (
    <QueryClientProvider client={queryClient}>
      <PatientSessionProvider hospital={hospital}>{children}</PatientSessionProvider>
    </QueryClientProvider>
  );
}
