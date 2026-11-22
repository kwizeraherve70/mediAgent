'use client';

import { useQuery } from '@tanstack/react-query';

import type { HospitalDirectoryDto } from '@mediagent/shared';

import type { AvailabilityDto, AvailabilityParams } from '@/features/appointments/api';
import { api } from '@/lib/api/client';
import { toQuery } from '@/lib/api/query';

/** Public (no sign-in) reads for a hospital's booking page. */
export function useDirectory(slug: string) {
  return useQuery({
    queryKey: ['directory', slug],
    queryFn: () =>
      api<HospitalDirectoryDto>(`/public/hospitals/${slug}/directory`, { auth: false }),
    staleTime: 5 * 60_000,
  });
}

export function usePublicAvailability(slug: string, params: AvailabilityParams | null) {
  return useQuery({
    queryKey: ['publicAvailability', slug, params],
    queryFn: () =>
      api<AvailabilityDto>(
        `/public/hospitals/${slug}/availability${toQuery({ ...(params ?? {}) })}`,
        {
          auth: false,
        },
      ),
    enabled: params !== null,
    // Slots change as people book; keep them fresh.
    staleTime: 15_000,
  });
}
