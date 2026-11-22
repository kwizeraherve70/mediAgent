'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';

import { phoneE164Schema, type PatientProfile } from '@mediagent/shared';

import { useErrorMessage } from '@/components/common/useErrorMessage';
import { useFieldError } from '@/components/common/useFieldError';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Field } from '@/components/ui/Field';
import { Input } from '@/components/ui/Input';

import { usePatientSession } from './PatientSessionProvider';

const phoneForm = z.object({ phone: phoneE164Schema });
const codeForm = z.object({
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/),
});

interface PhoneSignInProps {
  /** Called once the patient is signed in to this hospital. */
  onSignedIn?: (profile: PatientProfile) => void;
}

/** Phone number → 6-digit SMS code. Creates the patient record on first sign-in. */
export function PhoneSignIn({ onSignedIn }: PhoneSignInProps) {
  const t = useTranslations('patientSession');
  const v = useTranslations('validation');
  const locale = useLocale();
  const fieldError = useFieldError();
  const errorMessage = useErrorMessage();
  const { requestCode, verifyCode } = usePatientSession();
  const [phone, setPhone] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [resent, setResent] = useState(false);
  const codeInput = useRef<HTMLInputElement | null>(null);

  const phoneStep = useForm({
    resolver: zodResolver(phoneForm),
    defaultValues: { phone: '+250' },
  });
  const codeStep = useForm({ resolver: zodResolver(codeForm), defaultValues: { code: '' } });

  useEffect(() => {
    if (phone) codeInput.current?.focus();
  }, [phone]);

  const sendCode = phoneStep.handleSubmit(async (values) => {
    setError(null);
    try {
      await requestCode(values.phone, locale);
      setPhone(values.phone);
    } catch (err) {
      setError(err);
    }
  });

  const resend = async () => {
    if (!phone) return;
    setError(null);
    setResent(false);
    try {
      await requestCode(phone, locale);
      setResent(true);
    } catch (err) {
      setError(err);
    }
  };

  const verify = codeStep.handleSubmit(async ({ code }) => {
    if (!phone) return;
    setError(null);
    try {
      const profile = await verifyCode(phone, code);
      onSignedIn?.(profile);
    } catch (err) {
      setError(err);
    }
  });

  if (!phone) {
    return (
      <form onSubmit={sendCode} noValidate className="flex flex-col gap-4">
        {error ? <Alert tone="danger">{errorMessage(error)}</Alert> : null}
        <Field
          id="patient-phone"
          label={t('phone')}
          hint={t('phoneHint')}
          required
          error={fieldError(phoneStep.formState.errors.phone, { invalid_format: v('phone') })}
        >
          <Input
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            className="text-base"
            {...phoneStep.register('phone')}
          />
        </Field>
        <Button type="submit" size="lg" loading={phoneStep.formState.isSubmitting}>
          {t('sendCode')}
        </Button>
      </form>
    );
  }

  const { ref: registerCodeRef, ...codeField } = codeStep.register('code');
  return (
    <form onSubmit={verify} noValidate className="flex flex-col gap-4">
      <p className="text-base text-ink-muted" aria-live="polite">
        {t('codeSent', { phone })}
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
            setPhone(null);
            setError(null);
            codeStep.reset();
          }}
        >
          {t('changePhone')}
        </Button>
      </div>
    </form>
  );
}
