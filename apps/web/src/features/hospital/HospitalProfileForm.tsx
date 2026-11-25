'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useTranslations } from 'next-intl';
import { useForm } from 'react-hook-form';
import { z } from 'zod';

import { LOCALES, type HospitalDto } from '@mediagent/shared';

import { useErrorMessage } from '@/components/common/useErrorMessage';
import { useFieldError } from '@/components/common/useFieldError';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { Field } from '@/components/ui/Field';
import { Input, Select } from '@/components/ui/Input';

import { useUpdateHospital } from './api';

const formSchema = z.object({
  name: z.string().trim().min(2).max(120),
  address: z.string().trim().max(300),
  phone: z.string().trim().max(40),
  email: z.union([z.literal(''), z.email()]),
  defaultLocale: z.enum(LOCALES),
  whatsappPhoneNumberId: z.union([
    z.literal(''),
    z
      .string()
      .trim()
      .regex(/^\d{5,30}$/),
  ]),
  vapiPhoneNumberId: z.union([
    z.literal(''),
    z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9-]{8,100}$/),
  ]),
  chatRetentionDays: z.number().int().min(30).max(3650),
  notificationRetentionDays: z.number().int().min(30).max(3650),
  auditRetentionDays: z.number().int().min(30).max(3650),
  voiceTransferNumber: z.union([
    z.literal(''),
    z
      .string()
      .trim()
      .regex(/^\+[1-9]\d{7,14}$/),
  ]),
});
type FormValues = z.infer<typeof formSchema>;

export function HospitalProfileForm({ hospital }: { hospital: HospitalDto }) {
  const t = useTranslations('admin.hospital');
  const tc = useTranslations('common');
  const v = useTranslations('validation');
  const fieldError = useFieldError();
  const errorMessage = useErrorMessage();
  const update = useUpdateHospital();

  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      name: hospital.name,
      address: hospital.address ?? '',
      phone: hospital.phone ?? '',
      email: hospital.email ?? '',
      defaultLocale: hospital.defaultLocale,
      whatsappPhoneNumberId: hospital.whatsappPhoneNumberId ?? '',
      vapiPhoneNumberId: hospital.vapiPhoneNumberId ?? '',
      voiceTransferNumber: hospital.voiceTransferNumber ?? '',
      chatRetentionDays: hospital.chatRetentionDays,
      notificationRetentionDays: hospital.notificationRetentionDays,
      auditRetentionDays: hospital.auditRetentionDays,
    },
  });
  const { errors } = form.formState;

  const onSubmit = form.handleSubmit((values) => update.mutate(values));

  return (
    <Card>
      <CardHeader title={t('profileTitle')} />
      <CardBody>
        <form onSubmit={onSubmit} noValidate className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Field id="name" label={t('name')} required error={fieldError(errors.name)}>
              <Input {...form.register('name')} />
            </Field>
          </div>
          <div className="sm:col-span-2">
            <Field id="address" label={t('address')} error={fieldError(errors.address)}>
              <Input autoComplete="street-address" {...form.register('address')} />
            </Field>
          </div>
          <Field id="phone" label={t('phone')} error={fieldError(errors.phone)}>
            <Input type="tel" autoComplete="tel" {...form.register('phone')} />
          </Field>
          <Field
            id="email"
            label={t('email')}
            error={fieldError(errors.email, {
              invalid_format: v('email'),
              invalid_union: v('email'),
            })}
          >
            <Input type="email" {...form.register('email')} />
          </Field>
          <Field id="defaultLocale" label={t('defaultLocale')}>
            <Select {...form.register('defaultLocale')}>
              {LOCALES.map((locale) => (
                <option key={locale} value={locale}>
                  {tc(`localeSwitcher.${locale}`)}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            id="whatsappPhoneNumberId"
            label={t('whatsappNumberId')}
            hint={t('whatsappNumberIdHint')}
            error={fieldError(errors.whatsappPhoneNumberId, {
              invalid_format: t('whatsappNumberIdInvalid'),
              invalid_union: t('whatsappNumberIdInvalid'),
            })}
          >
            <Input inputMode="numeric" {...form.register('whatsappPhoneNumberId')} />
          </Field>
          <Field
            id="vapiPhoneNumberId"
            label={t('vapiNumberId')}
            hint={t('vapiNumberIdHint')}
            error={fieldError(errors.vapiPhoneNumberId, {
              invalid_format: t('vapiNumberIdInvalid'),
              invalid_union: t('vapiNumberIdInvalid'),
            })}
          >
            <Input {...form.register('vapiPhoneNumberId')} />
          </Field>
          <Field
            id="voiceTransferNumber"
            label={t('voiceTransferNumber')}
            hint={t('voiceTransferNumberHint')}
            error={fieldError(errors.voiceTransferNumber, {
              invalid_format: v('phone'),
              invalid_union: v('phone'),
            })}
          >
            <Input type="tel" placeholder="+2507…" {...form.register('voiceTransferNumber')} />
          </Field>
          <fieldset className="grid min-w-0 gap-4 sm:col-span-2 sm:grid-cols-3">
            <legend className="mb-1 text-sm font-semibold text-ink sm:col-span-3">
              {t('retention.title')}
            </legend>
            <p className="-mt-2 text-sm text-ink-muted sm:col-span-3">{t('retention.hint')}</p>
            {(
              ['chatRetentionDays', 'notificationRetentionDays', 'auditRetentionDays'] as const
            ).map((name) => (
              <Field
                key={name}
                id={name}
                label={t(`retention.${name}`)}
                error={errors[name] ? t('retention.invalid') : undefined}
              >
                <Input
                  type="number"
                  min={30}
                  max={3650}
                  inputMode="numeric"
                  {...form.register(name, { valueAsNumber: true })}
                />
              </Field>
            ))}
          </fieldset>
          <dl className="grid gap-1 text-sm">
            <dt className="font-medium">{t('bookingLink')}</dt>
            <dd className="text-ink-muted">/h/{hospital.slug}</dd>
            <dt className="mt-2 font-medium">{t('timezone')}</dt>
            <dd className="text-ink-muted">{hospital.timezone}</dd>
          </dl>
          <div className="flex flex-col gap-3 sm:col-span-2 sm:flex-row sm:items-center">
            <Button type="submit" loading={update.isPending}>
              {tc('actions.save')}
            </Button>
            {update.isSuccess && <Alert tone="success">{tc('actions.saved')}</Alert>}
            {update.isError && <Alert tone="danger">{errorMessage(update.error)}</Alert>}
          </div>
        </form>
      </CardBody>
    </Card>
  );
}
