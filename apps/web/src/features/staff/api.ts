'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import type { InviteStaffInput, StaffMemberDto, UpdateStaffInput } from '@mediagent/shared';

import { useHospitalApi } from '@/features/auth/useHospitalApi';
import { api } from '@/lib/api/client';

export function useStaff() {
  const { base, hospitalId } = useHospitalApi();
  return useQuery({
    queryKey: ['staff', hospitalId],
    queryFn: async () => (await api<{ items: StaffMemberDto[] }>(`${base}/staff`)).items,
  });
}

function useInvalidateStaff() {
  const { hospitalId } = useHospitalApi();
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ['staff', hospitalId] });
}

export function useInviteStaff() {
  const { base } = useHospitalApi();
  const invalidate = useInvalidateStaff();
  return useMutation({
    mutationFn: (body: InviteStaffInput) =>
      api<{ userId: string }>(`${base}/staff`, { method: 'POST', body }),
    onSuccess: invalidate,
  });
}

export function useUpdateStaff() {
  const { base } = useHospitalApi();
  const invalidate = useInvalidateStaff();
  return useMutation({
    mutationFn: ({ userId, body }: { userId: string; body: UpdateStaffInput }) =>
      api(`${base}/staff/${userId}`, { method: 'PATCH', body }),
    onSuccess: invalidate,
  });
}

export function useResendInvitation() {
  const { base } = useHospitalApi();
  return useMutation({
    mutationFn: (userId: string) =>
      api(`${base}/staff/${userId}/resend-invitation`, { method: 'POST' }),
  });
}
