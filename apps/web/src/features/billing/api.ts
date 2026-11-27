'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import type {
  BillingOverviewDto,
  BillingPortalDto,
  ChangePlanInput,
  CheckoutSessionDto,
  ManualPaymentInput,
  OnboardingDto,
  StartCheckoutInput,
  UpdateCardSubscriptionInput,
  PlatformHospitalDetailDto,
  PlatformOverviewDto,
  UpdateSubscriptionInput,
} from '@mediagent/shared';

import { useHospitalApi } from '@/features/auth/useHospitalApi';
import { api } from '@/lib/api/client';

/**
 * Subscription, usage and (for admins) payments of the current hospital. `confirming` polls
 * every 3 s: after returning from Dodo's checkout, until the webhook has activated the card.
 */
export function useBilling(options: { confirming?: boolean } = {}) {
  const { base, hospitalId } = useHospitalApi();
  return useQuery({
    queryKey: ['billing', hospitalId],
    queryFn: () => api<BillingOverviewDto>(`${base}/billing`),
    staleTime: 60_000,
    refetchInterval: (query) =>
      options.confirming && !query.state.data?.subscription.card?.live ? 3_000 : false,
  });
}

/** Starts a Dodo checkout and sends the browser to its hosted page. */
export function useStartCheckout() {
  const { base } = useHospitalApi();
  return useMutation({
    mutationFn: (body: StartCheckoutInput) =>
      api<CheckoutSessionDto>(`${base}/billing/checkout`, { method: 'POST', body }),
    onSuccess: ({ checkoutUrl }) => window.location.assign(checkoutUrl),
  });
}

function useBillingMutation<T>(run: (base: string, body: T) => Promise<BillingOverviewDto>) {
  const { base, hospitalId } = useHospitalApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: T) => run(base, body),
    onSuccess: (data) => qc.setQueryData(['billing', hospitalId], data),
  });
}

export function useChangePlan() {
  return useBillingMutation((base, body: ChangePlanInput) =>
    api<BillingOverviewDto>(`${base}/billing/plan`, { method: 'POST', body }),
  );
}

export function useUpdateCardSubscription() {
  return useBillingMutation((base, body: UpdateCardSubscriptionInput) =>
    api<BillingOverviewDto>(`${base}/billing/subscription`, { method: 'PATCH', body }),
  );
}

/** Opens Dodo's customer portal (card, invoices) in the same tab. */
export function useBillingPortal() {
  const { base } = useHospitalApi();
  return useMutation({
    mutationFn: () => api<BillingPortalDto>(`${base}/billing/portal`, { method: 'POST' }),
    onSuccess: ({ url }) => window.location.assign(url),
  });
}

export function useOnboarding() {
  const { base, hospitalId } = useHospitalApi();
  return useQuery({
    queryKey: ['onboarding', hospitalId],
    queryFn: () => api<OnboardingDto>(`${base}/onboarding`),
  });
}

export function useGoLive() {
  const { base, hospitalId } = useHospitalApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api<OnboardingDto>(`${base}/go-live`, { method: 'POST' }),
    onSuccess: (data) => qc.setQueryData(['onboarding', hospitalId], data),
  });
}

// ---------- platform console ----------

export function usePlatformOverview() {
  return useQuery({
    queryKey: ['platform', 'hospitals'],
    queryFn: () => api<PlatformOverviewDto>('/platform/hospitals'),
  });
}

export function usePlatformHospital(hospitalId: string) {
  return useQuery({
    queryKey: ['platform', 'hospital', hospitalId],
    queryFn: () => api<PlatformHospitalDetailDto>(`/platform/hospitals/${hospitalId}`),
  });
}

function usePlatformMutation<T>(
  hospitalId: string,
  run: (body: T) => Promise<PlatformHospitalDetailDto>,
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: (data) => {
      qc.setQueryData(['platform', 'hospital', hospitalId], data);
      void qc.invalidateQueries({ queryKey: ['platform', 'hospitals'] });
    },
  });
}

export function useUpdateSubscription(hospitalId: string) {
  return usePlatformMutation(hospitalId, (body: UpdateSubscriptionInput) =>
    api<PlatformHospitalDetailDto>(`/platform/hospitals/${hospitalId}`, { method: 'PATCH', body }),
  );
}

export function useRecordPayment(hospitalId: string) {
  return usePlatformMutation(hospitalId, (body: ManualPaymentInput) =>
    api<PlatformHospitalDetailDto>(`/platform/hospitals/${hospitalId}/payments`, {
      method: 'POST',
      body,
    }),
  );
}
