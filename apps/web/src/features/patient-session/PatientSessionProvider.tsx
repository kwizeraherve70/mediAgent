'use client';

import { useQueryClient } from '@tanstack/react-query';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

import type {
  AccessTokenResponse,
  OtpRequestedResponse,
  PatientProfile,
  PublicHospitalDto,
  UpdatePatientProfileInput,
} from '@mediagent/shared';

import type { HospitalScope } from '@/features/appointments/api';
import { api, refreshSession, session } from '@/lib/api/client';

type PatientSessionState =
  | { status: 'loading' }
  | { status: 'anonymous' }
  | { status: 'authenticated'; profile: PatientProfile };

interface PatientSessionValue {
  hospital: PublicHospitalDto;
  scope: HospitalScope;
  state: PatientSessionState;
  requestCode(email: string, locale: string): Promise<OtpRequestedResponse>;
  /** `acceptPrivacy`: the patient ticked "I agree" (required until they agreed to the current notice). */
  verifyCode(email: string, code: string, acceptPrivacy: boolean): Promise<PatientProfile>;
  updateProfile(input: UpdatePatientProfileInput): Promise<PatientProfile>;
  logout(): Promise<void>;
}

const PatientSessionContext = createContext<PatientSessionValue | null>(null);

interface PatientSessionProviderProps {
  hospital: PublicHospitalDto;
  children: ReactNode;
}

/**
 * A patient's session at one hospital (patients are per hospital). Restores it from the
 * patient refresh cookie; a session that belongs to another hospital counts as signed out here.
 */
export function PatientSessionProvider({ hospital, children }: PatientSessionProviderProps) {
  const queryClient = useQueryClient();
  const [state, setState] = useState<PatientSessionState>({ status: 'loading' });

  const loadProfile = useCallback(async () => {
    const profile = await api<PatientProfile>('/auth/patient/me');
    if (profile.hospitalId !== hospital.id) {
      session.setAccessToken(null);
      setState({ status: 'anonymous' });
      return null;
    }
    setState({ status: 'authenticated', profile });
    return profile;
  }, [hospital.id]);

  useEffect(() => {
    let cancelled = false;
    session.selectRealm('patient');
    (async () => {
      const ok = session.hasAccessToken() || (await refreshSession());
      if (cancelled) return;
      if (!ok) return setState({ status: 'anonymous' });
      try {
        await loadProfile();
      } catch {
        if (!cancelled) setState({ status: 'anonymous' });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadProfile]);

  useEffect(
    () =>
      session.onExpired(() => {
        session.setAccessToken(null);
        setState({ status: 'anonymous' });
      }),
    [],
  );

  const value = useMemo<PatientSessionValue>(
    () => ({
      hospital,
      scope: { hospitalId: hospital.id, base: `/hospitals/${hospital.id}` },
      state,
      requestCode: (email, locale) =>
        api<OtpRequestedResponse>('/auth/patient/otp', {
          method: 'POST',
          body: { hospitalSlug: hospital.slug, email, locale },
          auth: false,
        }),
      async verifyCode(email, code, acceptPrivacy) {
        const token = await api<AccessTokenResponse>('/auth/patient/verify', {
          method: 'POST',
          body: { hospitalSlug: hospital.slug, email, code, acceptPrivacy },
          auth: false,
        });
        session.setAccessToken(token.accessToken);
        const profile = await loadProfile();
        if (!profile) throw new Error('Signed in to a different hospital');
        return profile;
      },
      async updateProfile(input) {
        const profile = await api<PatientProfile>('/auth/patient/me', {
          method: 'PATCH',
          body: input,
        });
        setState({ status: 'authenticated', profile });
        return profile;
      },
      async logout() {
        await api('/auth/patient/logout', { method: 'POST', auth: false }).catch(() => undefined);
        session.setAccessToken(null);
        queryClient.removeQueries({ queryKey: ['appointments'] });
        setState({ status: 'anonymous' });
      },
    }),
    [hospital, state, loadProfile, queryClient],
  );

  return <PatientSessionContext value={value}>{children}</PatientSessionContext>;
}

export function usePatientSession(): PatientSessionValue {
  const context = useContext(PatientSessionContext);
  if (!context) throw new Error('usePatientSession must be used inside <PatientSessionProvider>');
  return context;
}
