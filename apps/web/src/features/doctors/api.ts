'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import type { CreateDoctorInput, DoctorDto, UpdateDoctorInput } from '@mediagent/shared';

import { useHospitalApi } from '@/features/auth/useHospitalApi';
import { api, ApiError } from '@/lib/api/client';

export function useDoctors() {
  const { base, hospitalId } = useHospitalApi();
  return useQuery({
    queryKey: ['doctors', hospitalId],
    queryFn: async () => (await api<{ items: DoctorDto[] }>(`${base}/doctors`)).items,
  });
}

export function useDoctor(doctorId: string) {
  const { base, hospitalId } = useHospitalApi();
  return useQuery({
    queryKey: ['doctor', hospitalId, doctorId],
    queryFn: () => api<DoctorDto>(`${base}/doctors/${doctorId}`),
  });
}

/** The signed-in user's own doctor profile; resolves to null if they don't have one. */
export function useMyDoctor() {
  const { base, hospitalId } = useHospitalApi();
  return useQuery({
    queryKey: ['myDoctor', hospitalId],
    queryFn: async () => {
      try {
        return await api<DoctorDto>(`${base}/doctors/me`);
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) return null;
        throw error;
      }
    },
  });
}

export function useCreateDoctor() {
  const { base, hospitalId } = useHospitalApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateDoctorInput) =>
      api<DoctorDto>(`${base}/doctors`, { method: 'POST', body }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['doctors', hospitalId] });
      void qc.invalidateQueries({ queryKey: ['departments', hospitalId] });
      void qc.invalidateQueries({ queryKey: ['staff', hospitalId] });
    },
  });
}

export function useUpdateDoctor(doctorId: string) {
  const { base, hospitalId } = useHospitalApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateDoctorInput) =>
      api<DoctorDto>(`${base}/doctors/${doctorId}`, { method: 'PATCH', body }),
    onSuccess: (data) => {
      qc.setQueryData(['doctor', hospitalId, doctorId], data);
      void qc.invalidateQueries({ queryKey: ['doctors', hospitalId] });
      void qc.invalidateQueries({ queryKey: ['departments', hospitalId] });
    },
  });
}
