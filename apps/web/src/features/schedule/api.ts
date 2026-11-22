'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import type {
  CreateTimeBlockInput,
  TimeBlockDto,
  WeeklyScheduleDto,
  WeeklyScheduleInput,
} from '@mediagent/shared';

import { useHospitalApi } from '@/features/auth/useHospitalApi';
import { api } from '@/lib/api/client';

export function useSchedule(doctorId: string) {
  const { base, hospitalId } = useHospitalApi();
  return useQuery({
    queryKey: ['schedule', hospitalId, doctorId],
    queryFn: () => api<WeeklyScheduleDto>(`${base}/doctors/${doctorId}/schedule`),
  });
}

export function useSaveSchedule(doctorId: string) {
  const { base, hospitalId } = useHospitalApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: WeeklyScheduleInput) =>
      api<WeeklyScheduleDto>(`${base}/doctors/${doctorId}/schedule`, { method: 'PUT', body }),
    onSuccess: (data) => qc.setQueryData(['schedule', hospitalId, doctorId], data),
  });
}

export function useTimeBlocks(doctorId: string) {
  const { base, hospitalId } = useHospitalApi();
  return useQuery({
    queryKey: ['timeBlocks', hospitalId, doctorId],
    queryFn: async () =>
      (await api<{ items: TimeBlockDto[] }>(`${base}/doctors/${doctorId}/time-blocks`)).items,
  });
}

export function useCreateTimeBlock(doctorId: string) {
  const { base, hospitalId } = useHospitalApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateTimeBlockInput) =>
      api<TimeBlockDto>(`${base}/doctors/${doctorId}/time-blocks`, { method: 'POST', body }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['timeBlocks', hospitalId, doctorId] }),
  });
}

export function useDeleteTimeBlock(doctorId: string) {
  const { base, hospitalId } = useHospitalApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (blockId: string) =>
      api(`${base}/doctors/${doctorId}/time-blocks/${blockId}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['timeBlocks', hospitalId, doctorId] }),
  });
}
