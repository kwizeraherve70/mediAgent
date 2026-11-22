'use client';

import { useCurrentHospital } from './useCurrentHospital';

/** Base API path for the current hospital. Only used inside the dashboard shell, which guarantees one. */
export function useHospitalApi() {
  const { current } = useCurrentHospital();
  if (!current) throw new Error('useHospitalApi() requires a current hospital');
  return { hospitalId: current.hospitalId, base: `/hospitals/${current.hospitalId}` };
}
