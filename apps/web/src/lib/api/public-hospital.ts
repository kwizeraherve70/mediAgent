import { cache } from 'react';

import type { PublicHospitalDto } from '@mediagent/shared';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api/v1';

/**
 * Server-side read of a hospital's public profile (for /h/[slug] layouts and metadata).
 * Returns null for unknown or inactive hospitals. Deduplicated per request.
 */
export const getPublicHospital = cache(async (slug: string): Promise<PublicHospitalDto | null> => {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) return null;
  const res = await fetch(`${API_URL}/public/hospitals/${slug}`, { cache: 'no-store' });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Hospital profile request failed with ${res.status}`);
  return (await res.json()) as PublicHospitalDto;
});
