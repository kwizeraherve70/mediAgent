'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';

import { LOCALES, type Locale, type PatientProfile } from '@mediagent/shared';

import { useErrorMessage } from '@/components/common/useErrorMessage';
import { useFieldError } from '@/components/common/useFieldError';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Field } from '@/components/ui/Field';
import { Input } from '@/components/ui/Input';

import { usePatientSession } from './PatientSessionProvider';

const nameForm = z.object({ fullName: z.string().trim().min(2).max(120) });

/** Collects the patient's name, which the hospital needs before a booking can be confirmed. */
export function PatientNameForm({ onSaved }: { onSaved: (profile: PatientProfile) => void }) {
  const t = useTranslations('patientSession');
  const fieldError = useFieldError();
  const errorMessage = useErrorMessage();
  const { updateProfile } = usePatientSession();
  const locale = useLocale();
  const [error, setError] = useState<unknown>(null);
  const form = useForm({ resolver: zodResolver(nameForm), defaultValues: { fullName: '' } });

  const onSubmit = form.handleSubmit(async ({ fullName }) => {
    setError(null);
    try {
      // New patients get their messages (confirmations, reminders) in the language they booked in.
      const language = (LOCALES as readonly string[]).includes(locale)
        ? (locale as Locale)
        : undefined;
      onSaved(await updateProfile({ fullName, ...(language && { locale: language }) }));
    } catch (err) {
      setError(err);
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <p className="text-base text-ink-muted">{t('nameIntro')}</p>
      {error ? <Alert tone="danger">{errorMessage(error)}</Alert> : null}
      <Field
        id="patient-name"
        label={t('fullName')}
        required
        error={fieldError(form.formState.errors.fullName)}
      >
        <Input autoComplete="name" className="text-base" {...form.register('fullName')} />
      </Field>
      <Button type="submit" size="lg" loading={form.formState.isSubmitting}>
        {t('saveName')}
      </Button>
    </form>
  );
}
