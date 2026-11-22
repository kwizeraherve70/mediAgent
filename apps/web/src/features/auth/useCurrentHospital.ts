'use client';

import { useCallback, useSyncExternalStore } from 'react';

import type { StaffProfile, StaffRole } from '@mediagent/shared';

import { useAuth } from './AuthProvider';

const STORAGE_KEY = 'mediagent.currentHospitalId';
const listeners = new Set<() => void>();

const store = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  get: () => (typeof window === 'undefined' ? null : window.localStorage.getItem(STORAGE_KEY)),
  set(id: string) {
    window.localStorage.setItem(STORAGE_KEY, id);
    listeners.forEach((l) => l());
  },
};

export type Membership = StaffProfile['memberships'][number];

export interface CurrentHospital {
  hospitalId: string;
  hospitalName: string;
  hospitalSlug: string;
  role: StaffRole;
}

/**
 * The hospital the signed-in staff member is working in. Picks the saved choice if it is still
 * one of their memberships, otherwise their first membership. (Only the id is stored locally.)
 */
export function useCurrentHospital() {
  const { state } = useAuth();
  const savedId = useSyncExternalStore(store.subscribe, store.get, () => null);
  const memberships = state.status === 'authenticated' ? state.profile.memberships : [];
  const current = memberships.find((m) => m.hospitalId === savedId) ?? memberships[0] ?? null;

  const select = useCallback((hospitalId: string) => store.set(hospitalId), []);

  return {
    current: current satisfies CurrentHospital | null,
    memberships,
    select,
    isAdmin: current?.role === 'HOSPITAL_ADMIN',
  };
}
