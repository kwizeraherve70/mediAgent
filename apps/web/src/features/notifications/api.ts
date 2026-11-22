'use client';

import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import type { NotificationDto, NotificationStatus } from '@mediagent/shared';

import { useHospitalApi } from '@/features/auth/useHospitalApi';
import { api } from '@/lib/api/client';
import { toQuery } from '@/lib/api/query';

/** The hospital's notification log, newest first. Refreshes every 30 s while open. */
export function useNotifications(status: NotificationStatus | undefined) {
  const { base, hospitalId } = useHospitalApi();
  return useQuery({
    queryKey: ['notifications', hospitalId, status ?? 'all'],
    queryFn: async () =>
      (await api<{ items: NotificationDto[] }>(`${base}/notifications${toQuery({ status })}`))
        .items,
    placeholderData: keepPreviousData,
    refetchInterval: 30_000,
  });
}

export function useRetryNotification() {
  const { base, hospitalId } = useHospitalApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      api<NotificationDto>(`${base}/notifications/${id}/retry`, { method: 'POST' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications', hospitalId] }),
  });
}
