'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';

import type { ReportDto } from '@mediagent/shared';

import { useHospitalApi } from '@/features/auth/useHospitalApi';
import { api } from '@/lib/api/client';
import { toQuery } from '@/lib/api/query';

/** The report for local days `from`–`to` (both inclusive). Keeps the last one while reloading. */
export function useReport(range: { from: string; to: string }) {
  const { base, hospitalId } = useHospitalApi();
  return useQuery({
    queryKey: ['report', hospitalId, range.from, range.to],
    queryFn: () => api<ReportDto>(`${base}/reports${toQuery(range)}`),
    placeholderData: keepPreviousData,
  });
}
