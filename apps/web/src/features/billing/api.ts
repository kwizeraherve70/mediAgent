'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import type {
  BillingOverviewDto,
  CreatePaymentInput,
  ManualPaymentInput,
  OnboardingDto,
  PaymentDto,
  PlatformHospitalDetailDto,
  PlatformOverviewDto,
  UpdateSubscriptionInput,
} from '@mediagent/shared';

import { useHospitalApi } from '@/features/auth/useHospitalApi';
import { api } from '@/lib/api/client';

/** Subscription, usage and (for admins) payments of the current hospital. */
export function useBilling() {
  const { base, hospitalId } = useHospitalApi();
  return useQuery({
    queryKey: ['billing', hospitalId],
    queryFn: () => api<BillingOverviewDto>(`${base}/billing`),
    staleTime: 60_000,
  });
}

export function useStartPayment() {
  const { base, hospitalId } = useHospitalApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreatePaymentInput) =>
      api<PaymentDto>(`${base}/billing/payments`, { method: 'POST', body }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['billing', hospitalId] }),
  });
}

/** Polls a payment every 3 s while it waits for approval on the payer's phone. */
export function usePayment(paymentId: string | null) {
  const { base, hospitalId } = useHospitalApi();
  const qc = useQueryClient();
  return useQuery({
    queryKey: ['payment', hospitalId, paymentId],
    enabled: paymentId !== null,
    queryFn: async () => {
      const payment = await api<PaymentDto>(`${base}/billing/payments/${paymentId}`);
      if (payment.status !== 'PENDING') {
        void qc.invalidateQueries({ queryKey: ['billing', hospitalId] });
      }
      return payment;
    },
    refetchInterval: (query) => (query.state.data?.status === 'PENDING' ? 3_000 : false),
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
