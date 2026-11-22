'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';

import { CONTACT_CHANNELS, LOCALES, phoneE164Schema, type PatientDto } from '@mediagent/shared';

import { useErrorMessage } from '@/components/common/useErrorMessage';
import { useFieldError } from '@/components/common/useFieldError';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Field } from '@/components/ui/Field';
import { Input, Select } from '@/components/ui/Input';
import { ApiError } from '@/lib/api/client';

import { useCreatePatient, useUpdatePatient } from './api';

const formSchema = z.object({
  phone: phoneE164Schema,
  fullName: z.string().trim().min(2).max(120),
  email: z.union([z.literal(''), z.email().max(254)]),
  preferredChannel: z.enum(CONTACT_CHANNELS),
  locale: z.enum(LOCALES),
  hospitalPatientId: z.string().trim().max(64),
});
type FormValues = z.infer<typeof formSchema>;

interface PatientFormProps {
  /** Edit this patient; omit to register a new one. */
  patient?: PatientDto;
  onSaved: (patient: PatientDto) => void;
  /** Called when the phone already belongs to a patient (create only). */
  onExists?: (phone: string) => void;
}

export function PatientForm({ patient, onSaved, onExists }: PatientFormProps) {
  const t = useTranslations('patients.form');
  const tl = useTranslations('common.localeSwitcher');
  const tc = useTranslations('contactChannel');
  const tCommon = useTranslations('common');
  const v = useTranslations('validation');
  const fieldError = useFieldError();
  const errorMessage = useErrorMessage();
  const create = useCreatePatient();
  const update = useUpdatePatient(patient?.id ?? '');
  const [error, setError] = useState<unknown>(null);

  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      phone: patient?.phone ?? '+250',
      fullName: patient?.fullName ?? '',
      email: patient?.email ?? '',
      preferredChannel: patient?.preferredChannel ?? 'SMS',
      locale: patient?.locale ?? 'rw',
      hospitalPatientId: patient?.hospitalPatientId ?? '',
    },
  });
  const { errors, isSubmitting } = form.formState;

  const onSubmit = form.handleSubmit(async (values) => {
    setError(null);
    try {
      const body = {
        ...values,
        email: values.email || null,
        hospitalPatientId: values.hospitalPatientId || null,
      };
      onSaved(patient ? await update.mutateAsync(body) : await create.mutateAsync(body));
    } catch (err) {
      setError(err);
    }
  });

  const exists = error instanceof ApiError && error.code === 'PATIENT_EXISTS';

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      {error ? (
        <Alert tone="danger">
          {errorMessage(error)}
          {exists && onExists && (
            <>
              {' '}
              <button
                type="button"
                className="font-medium underline"
                onClick={() => onExists(form.getValues('phone'))}
              >
                {t('findExisting')}
              </button>
            </>
          )}
        </Alert>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          id="patient-fullName"
          label={t('fullName')}
          required
          error={fieldError(errors.fullName)}
        >
          <Input autoComplete="off" {...form.register('fullName')} />
        </Field>
        <Field
          id="patient-phone"
          label={t('phone')}
          required
          error={fieldError(errors.phone, { invalid_format: v('phone') })}
        >
          <Input type="tel" inputMode="tel" autoComplete="off" {...form.register('phone')} />
        </Field>
        <Field
          id="patient-email"
          label={`${t('email')} (${tCommon('optional')})`}
          error={fieldError(errors.email, {
            invalid_format: v('email'),
            invalid_union: v('email'),
          })}
        >
          <Input type="email" autoComplete="off" {...form.register('email')} />
        </Field>
        <Field
          id="patient-hospitalPatientId"
          label={`${t('hospitalPatientId')} (${tCommon('optional')})`}
          hint={t('hospitalPatientIdHint')}
          error={fieldError(errors.hospitalPatientId)}
        >
          <Input autoComplete="off" {...form.register('hospitalPatientId')} />
        </Field>
        <Field id="patient-channel" label={t('preferredChannel')}>
          <Select {...form.register('preferredChannel')}>
            {CONTACT_CHANNELS.map((c) => (
              <option key={c} value={c}>
                {tc(c)}
              </option>
            ))}
          </Select>
        </Field>
        <Field id="patient-locale" label={t('locale')}>
          <Select {...form.register('locale')}>
            {LOCALES.map((l) => (
              <option key={l} value={l}>
                {tl(l)}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <div>
        <Button type="submit" loading={isSubmitting}>
          {patient ? tCommon('actions.save') : t('create')}
        </Button>
      </div>
    </form>
  );
}
