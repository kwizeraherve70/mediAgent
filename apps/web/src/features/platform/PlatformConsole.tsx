'use client';

import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';

import { PLANS, SUBSCRIPTION_STATES } from '@mediagent/shared';

import { PageHeader } from '@/components/common/PageHeader';
import { EmptyState, ErrorState, LoadingState } from '@/components/common/States';
import { Badge } from '@/components/ui/Badge';
import { Card, CardBody } from '@/components/ui/Card';
import { Table, Td, Th } from '@/components/ui/Table';
import { useAuth } from '@/features/auth/AuthProvider';
import { usePlatformOverview } from '@/features/billing/api';
import { StateBadge, useBillingFormat } from '@/features/billing/parts';
import { Link } from '@/i18n/navigation';

/** Platform pages are for super admins only (the API enforces the same). */
export function SuperAdminGate({ children }: { children: ReactNode }) {
  const t = useTranslations('dashboard.forbidden');
  const { state } = useAuth();
  if (state.status !== 'authenticated' || !state.profile.isSuperAdmin) {
    return (
      <EmptyState>
        <span className="block font-semibold text-ink">{t('title')}</span>
        {t('description')}
      </EmptyState>
    );
  }
  return children;
}

/** Every hospital on the platform, its subscription and usage, and the money coming in. */
export function PlatformConsole() {
  const t = useTranslations('platform');
  const tb = useTranslations('billing');
  const f = useBillingFormat();
  const overview = usePlatformOverview();

  return (
    <SuperAdminGate>
      <PageHeader title={t('title')} description={t('description')} />
      {overview.isPending ? (
        <LoadingState />
      ) : overview.isError ? (
        <ErrorState error={overview.error} onRetry={() => void overview.refetch()} />
      ) : (
        <div className="flex flex-col gap-6">
          <dl className="grid gap-4 sm:grid-cols-3">
            <Tile label={t('totals.hospitals')} value={f.number(overview.data.hospitals.length)} />
            <Tile
              label={t('totals.mrr')}
              value={f.money(overview.data.totals.monthlyRecurringCents)}
            />
            <Tile
              label={t('totals.collected')}
              value={f.money(overview.data.totals.collectedLast30DaysCents)}
            />
          </dl>
          <ul className="flex flex-wrap gap-2" aria-label={t('totals.byState')}>
            {SUBSCRIPTION_STATES.map((state) => (
              <li key={state} className="flex items-center gap-1 text-sm">
                <StateBadge state={state} />
                <span className="tabular-nums">{overview.data.totals.byState[state] ?? 0}</span>
              </li>
            ))}
          </ul>
          <Card>
            <CardBody>
              <Table>
                <thead>
                  <tr>
                    <Th>{t('table.hospital')}</Th>
                    <Th>{t('table.state')}</Th>
                    <Th>{t('table.plan')}</Th>
                    <Th className="text-right">{t('table.doctors')}</Th>
                    <Th className="text-right">{t('table.conversations')}</Th>
                    <Th>{t('table.periodEnd')}</Th>
                    <Th>{t('table.admin')}</Th>
                  </tr>
                </thead>
                <tbody>
                  {overview.data.hospitals.map((h) => {
                    const plan = PLANS[h.subscription.plan];
                    return (
                      <tr key={h.id}>
                        <Td>
                          <Link
                            href={`/platform/hospitals/${h.id}`}
                            className="font-medium text-brand-700 hover:underline"
                          >
                            {h.name}
                          </Link>
                          <span className="block text-xs text-ink-muted">/h/{h.slug}</span>
                          <span className="mt-1 flex flex-wrap gap-1">
                            {!h.isActive && <Badge tone="danger">{t('suspended')}</Badge>}
                            {!h.published && <Badge>{t('notLive')}</Badge>}
                          </span>
                        </Td>
                        <Td>
                          <StateBadge state={h.subscription.state} />
                        </Td>
                        <Td>{tb(`plans.${h.subscription.plan}.name`)}</Td>
                        <Td className="text-right tabular-nums">
                          {h.subscription.usage.doctors}
                          {plan.maxDoctors !== null && ` / ${plan.maxDoctors}`}
                        </Td>
                        <Td className="text-right tabular-nums">
                          {f.number(h.subscription.usage.conversationsThisMonth)} /{' '}
                          {f.number(plan.monthlyConversations)}
                        </Td>
                        <Td>{h.subscription.periodEnd ? f.date(h.subscription.periodEnd) : '—'}</Td>
                        <Td className="max-w-48 truncate">{h.admins[0]?.email ?? '—'}</Td>
                      </tr>
                    );
                  })}
                </tbody>
              </Table>
            </CardBody>
          </Card>
        </div>
      )}
    </SuperAdminGate>
  );
}

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-line bg-surface px-4 py-4">
      <dt className="text-sm text-ink-muted">{label}</dt>
      <dd className="mt-1 font-display text-2xl font-bold tabular-nums">{value}</dd>
    </div>
  );
}
