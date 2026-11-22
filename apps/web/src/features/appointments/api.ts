'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import type {
  AppointmentDto,
  CreateHoldInput,
  DepartmentAvailabilityDto,
  DoctorAvailabilityDto,
  ListAppointmentsQuery,
  RescheduleInput,
  UpdateAppointmentStatusInput,
} from '@mediagent/shared';

import { api } from '@/lib/api/client';
import { toQuery } from '@/lib/api/query';

/**
 * Appointment hooks shared by patient pages and the staff dashboard. Both talk to
 * /hospitals/:id/appointments; the API scopes results by who is signed in.
 */
export interface HospitalScope {
  hospitalId: string;
  /** `/hospitals/<id>` */
  base: string;
}

export type AvailabilityParams =
  | { doctorId: string; from: string; to: string }
  | { departmentId: string; from: string; to: string };

export type AvailabilityDto = DoctorAvailabilityDto | DepartmentAvailabilityDto;

export function useAppointments(scope: HospitalScope, query: ListAppointmentsQuery) {
  return useQuery({
    queryKey: ['appointments', scope.hospitalId, query],
    queryFn: async () =>
      (await api<{ items: AppointmentDto[] }>(`${scope.base}/appointments${toQuery({ ...query })}`))
        .items,
  });
}

/** Staff availability (tenant route). Patients browse through the public route instead. */
export function useAvailability(scope: HospitalScope, params: AvailabilityParams | null) {
  return useQuery({
    queryKey: ['availability', scope.hospitalId, params],
    queryFn: () =>
      api<AvailabilityDto>(`${scope.base}/availability${toQuery({ ...(params ?? {}) })}`),
    enabled: params !== null,
  });
}

/** Everything a booking change can affect: lists and free slots (staff and public). */
function useInvalidateBookings(scope: HospitalScope) {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: ['appointments', scope.hospitalId] });
    void qc.invalidateQueries({ queryKey: ['availability', scope.hospitalId] });
    void qc.invalidateQueries({ queryKey: ['publicAvailability'] });
  };
}

export function useCreateHold(scope: HospitalScope) {
  return useMutation({
    mutationFn: ({ input, idempotencyKey }: { input: CreateHoldInput; idempotencyKey: string }) =>
      api<AppointmentDto>(`${scope.base}/appointments/holds`, {
        method: 'POST',
        body: input,
        headers: { 'Idempotency-Key': idempotencyKey },
      }),
  });
}

export function useConfirmHold(scope: HospitalScope) {
  const invalidate = useInvalidateBookings(scope);
  return useMutation({
    mutationFn: (id: string) =>
      api<AppointmentDto>(`${scope.base}/appointments/${id}/confirm`, { method: 'POST' }),
    onSuccess: invalidate,
  });
}

export function useReleaseHold(scope: HospitalScope) {
  const invalidate = useInvalidateBookings(scope);
  return useMutation({
    mutationFn: (id: string) => api(`${scope.base}/appointments/${id}/hold`, { method: 'DELETE' }),
    onSuccess: invalidate,
  });
}

export function useCancelAppointment(scope: HospitalScope) {
  const invalidate = useInvalidateBookings(scope);
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason?: string }) =>
      api<AppointmentDto>(`${scope.base}/appointments/${id}/cancel`, {
        method: 'POST',
        body: reason ? { reason } : {},
      }),
    onSuccess: invalidate,
  });
}

export function useRescheduleAppointment(scope: HospitalScope) {
  const invalidate = useInvalidateBookings(scope);
  return useMutation({
    mutationFn: ({
      id,
      input,
      idempotencyKey,
    }: {
      id: string;
      input: RescheduleInput;
      idempotencyKey: string;
    }) =>
      api<AppointmentDto>(`${scope.base}/appointments/${id}/reschedule`, {
        method: 'POST',
        body: input,
        headers: { 'Idempotency-Key': idempotencyKey },
      }),
    onSuccess: invalidate,
  });
}

export function useUpdateAppointmentStatus(scope: HospitalScope) {
  const invalidate = useInvalidateBookings(scope);
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateAppointmentStatusInput }) =>
      api<AppointmentDto>(`${scope.base}/appointments/${id}/status`, {
        method: 'PATCH',
        body: input,
      }),
    onSuccess: invalidate,
  });
}
