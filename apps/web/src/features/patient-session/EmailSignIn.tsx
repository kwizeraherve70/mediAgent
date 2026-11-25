'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';

import { emailSchema, type PatientProfile } from '@mediagent/shared';

import { useErrorMessage } from '@/components/common/useErrorMessage';
import { useFieldError } from '@/components/common/useFieldError';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Field } from '@/components/ui/Field';
import { Input } from '@/components/ui/Input';
import { Link } from '@/i18n/navigation';

import { usePatientSession } from './PatientSessionProvider';

const emailForm = z.object({ email: emailSchema });
const codeForm = z.object({
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/),
});

interface EmailSignInProps {
  /** Called once the patient is signed in to this hospital. */
  onSignedIn?: (profile: PatientProfile) => void;
}

/** Email → 6-digit code by email. Creates the patient record on first sign-in. */
export function EmailSignIn({ onSignedIn }: EmailSignInProps) {
  const t = useTranslations('patientSession');
  const v = useTranslations('validation');
  const locale = useLocale();
  const fieldError = useFieldError();
  const errorMessage = useErrorMessage();
  const { requestCode, verifyCode } = usePatientSession();
  const [email, setEmail] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [resent, setResent] = useState(false);
  const [agree, setAgree] = useState(false);
  const codeInput = useRef<HTMLInputElement | null>(null);

  const emailStep = useForm({
    resolver: zodResolver(emailForm),
    defaultValues: { email: '' },
  });
  const codeStep = useForm({ resolver: zodResolver(codeForm), defaultValues: { code: '' } });

  useEffect(() => {
    if (email) codeInput.current?.focus();
  }, [email]);

  const sendCode = emailStep.handleSubmit(async (values) => {
    setError(null);
    try {
      await requestCode(values.email, locale);
      setEmail(values.email);
    } catch (err) {
      setError(err);
    }
  });

  const resend = async () => {
    if (!email) return;
    setError(null);
    setResent(false);
    try {
      await requestCode(email, locale);
      setResent(true);
    } catch (err) {
      setError(err);
    }
  };

  const verify = codeStep.handleSubmit(async ({ code }) => {
    if (!email) return;
    setError(null);
    try {
      const profile = await verifyCode(email, code, agree);
      onSignedIn?.(profile);
    } catch (err) {
      setError(err);
    }
  });

  if (!email) {
    return (
      <form onSubmit={sendCode} noValidate className="flex flex-col gap-4">
        {error ? <Alert tone="danger">{errorMessage(error)}</Alert> : null}
        <Field
          id="patient-email"
          label={t('email')}
          hint={t('emailHint')}
          required
          error={fieldError(emailStep.formState.errors.email, { invalid_format: v('email') })}
        >
          <Input
            type="email"
            inputMode="email"
            autoComplete="email"
            className="text-base"
            {...emailStep.register('email')}
          />
        </Field>
        <Button type="submit" size="lg" loading={emailStep.formState.isSubmitting}>
          {t('sendCode')}
        </Button>
      </form>
    );
  }

  const { ref: registerCodeRef, ...codeField } = codeStep.register('code');
  return (
    <form onSubmit={verify} noValidate className="flex flex-col gap-4">
      <p className="text-base text-ink-muted" aria-live="polite">
        {t('codeSent', { email })}
      </p>
      {error ? <Alert tone="danger">{errorMessage(error)}</Alert> : null}
      {resent && !error ? <Alert tone="success">{t('codeResent')}</Alert> : null}
      <Field
        id="patient-code"
        label={t('code')}
        required
        error={fieldError(codeStep.formState.errors.code, { invalid_format: t('codeInvalid') })}
      >
        <Input
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          className="text-base tracking-widest tabular-nums"
          ref={(el) => {
            registerCodeRef(el);
            codeInput.current = el;
          }}
          {...codeField}
        />
      </Field>
      <div className="flex items-start gap-3">
        <input
          id="privacy-consent"
          type="checkbox"
          checked={agree}
          onChange={(e) => setAgree(e.target.checked)}
          className="mt-0.5 size-5 shrink-0 rounded border-line accent-brand-700"
        />
        <label htmlFor="privacy-consent" className="text-sm text-ink">
          {t.rich('privacyConsent', {
            link: (chunks) => (
              <Link
                href="/privacy"
                target="_blank"
                className="font-medium text-brand-700 underline underline-offset-2"
              >
                {chunks}
              </Link>
            ),
          })}
        </label>
      </div>
      <Button type="submit" size="lg" loading={codeStep.formState.isSubmitting}>
        {t('verify')}
      </Button>
      <div className="flex flex-wrap gap-2">
        <Button variant="ghost" size="sm" onClick={() => void resend()}>
          {t('resend')}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            setEmail(null);
            setError(null);
            codeStep.reset();
          }}
        >
          {t('changeEmail')}
        </Button>
      </div>
    </form>
  );
}
