import { Check } from 'lucide-react';
import Image from 'next/image';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';

import { PLANS, TRIAL_DAYS, TRIAL_PLAN } from '@mediagent/shared';

import { cn } from '@/lib/cn';

// CC0 (public domain): "Ethiopian health worker outside health facility", https://www.rawpixel.com/image/8759342
import healthWorker from './assets/health-worker.webp';

/** The setup wizard's own steps (`setup.steps.*`), so this list can't drift from the wizard. */
const SETUP_STEPS = ['account', 'hospital', 'departments', 'doctors', 'policy', 'live'] as const;

/** Sign-up's side panel: what happens after the form, and what the trial includes. */
export function SignupAside({ className }: { className?: string }) {
  const t = useTranslations('auth.signup.aside');
  const ts = useTranslations('setup.steps');
  const tp = useTranslations('auth.signup.plan');
  const tb = useTranslations('billing.plans');
  const plan = PLANS[TRIAL_PLAN];

  return (
    <aside aria-labelledby="signup-next" className={className}>
      <Image
        src={healthWorker}
        alt={t('photoAlt')}
        placeholder="blur"
        sizes="480px"
        className="mb-8 hidden aspect-[12/5] w-full rounded-xl border border-line object-cover object-[center_25%] lg:block"
      />
      <h2 id="signup-next" className="font-display text-lg font-semibold sm:text-xl">
        {t('title')}
      </h2>
      <ol className="mt-5 flex flex-col gap-3">
        <Step n={1} current label={t('create')} now={t('now')} />
        {SETUP_STEPS.map((step, i) => (
          <Step key={step} n={i + 2} label={ts(`${step}.title`)} />
        ))}
      </ol>

      <div className="mt-8 border-t border-line pt-6">
        <h3 className="font-semibold text-ink">
          {t('trialTitle', { days: TRIAL_DAYS, plan: tp(TRIAL_PLAN) })}
        </h3>
        <ul className="mt-3 flex flex-col gap-2 text-sm text-ink">
          <Included>
            {plan.maxDoctors === null
              ? tb('unlimitedDoctors')
              : tb('doctors', { count: plan.maxDoctors })}
          </Included>
          <Included>{tb('conversations', { count: plan.monthlyConversations })}</Included>
          {plan.channels.map((c) => (
            <Included key={c}>{tb(`channel.${c}`)}</Included>
          ))}
          <Included>{t('noCard')}</Included>
        </ul>
        <p className="mt-4 text-sm text-ink-muted">{t('afterTrial', { days: TRIAL_DAYS })}</p>
      </div>
    </aside>
  );
}

function Step({
  n,
  label,
  current = false,
  now,
}: {
  n: number;
  label: string;
  current?: boolean;
  now?: string;
}) {
  return (
    <li className="flex items-center gap-3 text-sm" aria-current={current ? 'step' : undefined}>
      <span
        aria-hidden="true"
        className={cn(
          'flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold tabular-nums',
          current ? 'bg-brand-700 text-white' : 'border border-line bg-surface text-ink-muted',
        )}
      >
        {n}
      </span>
      <span className={current ? 'font-semibold text-ink' : 'text-ink'}>{label}</span>
      {current && now ? (
        <span className="rounded-full bg-brand-50 px-2 py-0.5 text-xs font-medium text-brand-700">
          {now}
        </span>
      ) : null}
    </li>
  );
}

function Included({ children }: { children: ReactNode }) {
  return (
    <li className="flex items-start gap-2">
      <Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-brand-700" />
      <span>{children}</span>
    </li>
  );
}
