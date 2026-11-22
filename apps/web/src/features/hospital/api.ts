'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import type {
  BookingPolicyDto,
  BookingPolicyInput,
  CreateHolidayInput,
  HolidayDto,
  HospitalDto,
  OperatingHoursDto,
  OperatingHoursInput,
  UpdateHospitalInput,
} from '@mediagent/shared';

import { useHospitalApi } from '@/features/auth/useHospitalApi';
import { api } from '@/lib/api/client';

export function useHospital() {
  const { base, hospitalId } = useHospitalApi();
  return useQuery({ queryKey: ['hospital', hospitalId], queryFn: () => api<HospitalDto>(base) });
}

export function useUpdateHospital() {
  const { base, hospitalId } = useHospitalApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateHospitalInput) => api<HospitalDto>(base, { method: 'PATCH', body }),
    onSuccess: (data) => qc.setQueryData(['hospital', hospitalId], data),
  });
}

export function useOperatingHours() {
  const { base, hospitalId } = useHospitalApi();
  return useQuery({
    queryKey: ['operatingHours', hospitalId],
    queryFn: () => api<OperatingHoursDto>(`${base}/operating-hours`),
  });
}

export function useSaveOperatingHours() {
  const { base, hospitalId } = useHospitalApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: OperatingHoursInput) =>
      api<OperatingHoursDto>(`${base}/operating-hours`, { method: 'PUT', body }),
    onSuccess: (data) => qc.setQueryData(['operatingHours', hospitalId], data),
  });
}

export function useHolidays() {
  const { base, hospitalId } = useHospitalApi();
  return useQuery({
    queryKey: ['holidays', hospitalId],
    queryFn: async () => (await api<{ items: HolidayDto[] }>(`${base}/holidays`)).items,
  });
}

export function useCreateHoliday() {
  const { base, hospitalId } = useHospitalApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateHolidayInput) =>
      api<HolidayDto>(`${base}/holidays`, { method: 'POST', body }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['holidays', hospitalId] }),
  });
}

export function useDeleteHoliday() {
  const { base, hospitalId } = useHospitalApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api(`${base}/holidays/${id}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['holidays', hospitalId] }),
  });
}

export function useBookingPolicy() {
  const { base, hospitalId } = useHospitalApi();
  return useQuery({
    queryKey: ['bookingPolicy', hospitalId],
    queryFn: () => api<BookingPolicyDto>(`${base}/booking-policy`),
  });
}

export function useSaveBookingPolicy() {
  const { base, hospitalId } = useHospitalApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: BookingPolicyInput) =>
      api<BookingPolicyDto>(`${base}/booking-policy`, { method: 'PUT', body }),
    onSuccess: (data) => qc.setQueryData(['bookingPolicy', hospitalId], data),
  });
}
