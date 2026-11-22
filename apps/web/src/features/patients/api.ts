'use client';

import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import type { CreatePatientInput, PatientDto, UpdatePatientInput } from '@mediagent/shared';

import { useHospitalApi } from '@/features/auth/useHospitalApi';
import { api } from '@/lib/api/client';
import { toQuery } from '@/lib/api/query';

export function usePatients(q: string) {
  const { base, hospitalId } = useHospitalApi();
  return useQuery({
    queryKey: ['patients', hospitalId, q],
    queryFn: async () =>
      (await api<{ items: PatientDto[] }>(`${base}/patients${toQuery({ q })}`)).items,
    placeholderData: keepPreviousData,
  });
}

export function useCreatePatient() {
  const { base, hospitalId } = useHospitalApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreatePatientInput) =>
      api<PatientDto>(`${base}/patients`, { method: 'POST', body }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['patients', hospitalId] }),
  });
}

export function useUpdatePatient(patientId: string) {
  const { base, hospitalId } = useHospitalApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdatePatientInput) =>
      api<PatientDto>(`${base}/patients/${patientId}`, { method: 'PATCH', body }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['patients', hospitalId] });
      void qc.invalidateQueries({ queryKey: ['appointments', hospitalId] });
    },
  });
}

export function usePatient(patientId: string | null) {
  const { base, hospitalId } = useHospitalApi();
  return useQuery({
    queryKey: ['patient', hospitalId, patientId],
    queryFn: () => api<PatientDto>(`${base}/patients/${patientId}`),
    enabled: patientId !== null,
  });
}
