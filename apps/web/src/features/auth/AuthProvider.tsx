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

import type { AccessTokenResponse, StaffProfile } from '@mediagent/shared';

import { api, refreshSession, session } from '@/lib/api/client';

type AuthState =
  | { status: 'loading' }
  | { status: 'anonymous' }
  | { status: 'authenticated'; profile: StaffProfile };

interface AuthContextValue {
  state: AuthState;
  login(email: string, password: string): Promise<void>;
  /** Starts a session from a token the API just issued (e.g. after accepting an invitation). */
  startSession(token: AccessTokenResponse): Promise<void>;
  logout(): Promise<void>;
  reloadProfile(): Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [state, setState] = useState<AuthState>({ status: 'loading' });

  const loadProfile = useCallback(async () => {
    const profile = await api<StaffProfile>('/auth/me');
    setState({ status: 'authenticated', profile });
  }, []);

  // Restore the session on first load: memory token if present, otherwise the refresh cookie.
  useEffect(() => {
    let cancelled = false;
    session.selectRealm('staff');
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
        queryClient.clear();
        setState({ status: 'anonymous' });
      }),
    [queryClient],
  );

  const startSession = useCallback(
    async (token: AccessTokenResponse) => {
      session.setAccessToken(token.accessToken);
      await loadProfile();
    },
    [loadProfile],
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      state,
      startSession,
      reloadProfile: loadProfile,
      async login(email, password) {
        const token = await api<AccessTokenResponse>('/auth/login', {
          method: 'POST',
          body: { email, password },
          auth: false,
        });
        await startSession(token);
      },
      async logout() {
        await api('/auth/logout', { method: 'POST', auth: false }).catch(() => undefined);
        session.setAccessToken(null);
        queryClient.clear();
        setState({ status: 'anonymous' });
      },
    }),
    [state, startSession, loadProfile, queryClient],
  );

  return <AuthContext value={value}>{children}</AuthContext>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside <AuthProvider>');
  return context;
}
