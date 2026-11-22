'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useTranslations } from 'next-intl';
import { useForm } from 'react-hook-form';

import {
  bookingPolicySchema,
  type BookingPolicyDto,
  type BookingPolicyInput,
} from '@mediagent/shared';

import { useErrorMessage } from '@/components/common/useErrorMessage';
import { useFieldError } from '@/components/common/useFieldError';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Card, CardBody } from '@/components/ui/Card';
import { Field } from '@/components/ui/Field';
import { Input } from '@/components/ui/Input';

import { useSaveBookingPolicy } from './api';

export function BookingPolicyForm({ policy }: { policy: BookingPolicyDto }) {
  const t = useTranslations('admin.policies');
  const tc = useTranslations('common.actions');
  const v = useTranslations('validation');
  const fieldError = useFieldError();
  const errorMessage = useErrorMessage();
  const save = useSaveBookingPolicy();
  const form = useForm<BookingPolicyInput>({
    resolver: zodResolver(bookingPolicySchema),
    defaultValues: policy,
  });
  const { errors } = form.formState;
  const numberError = (error: Parameters<typeof fieldError>[0]) =>
    fieldError(error, {
      invalid_type: v('number'),
      too_small: v('invalid'),
      too_big: v('invalid'),
    });

  return (
    <Card>
      <CardBody>
        <form
          onSubmit={form.handleSubmit((values) => save.mutate(values))}
          noValidate
          className="flex max-w-xl flex-col gap-4"
        >
          <Field
            id="horizonDays"
            label={t('horizonDays')}
            hint={t('horizonHint')}
            required
            error={numberError(errors.horizonDays)}
          >
            <Input
              type="number"
              inputMode="numeric"
              min={1}
              max={365}
              {...form.register('horizonDays', { valueAsNumber: true })}
            />
          </Field>
          <Field
            id="cancelCutoffMinutes"
            label={t('cancelCutoff')}
            hint={t('cancelCutoffHint')}
            required
            error={numberError(errors.cancelCutoffMinutes)}
          >
            <Input
              type="number"
              inputMode="numeric"
              min={0}
              step={15}
              {...form.register('cancelCutoffMinutes', { valueAsNumber: true })}
            />
          </Field>
          <Field
            id="holdMinutes"
            label={t('holdMinutes')}
            hint={t('holdHint')}
            required
            error={numberError(errors.holdMinutes)}
          >
            <Input
              type="number"
              inputMode="numeric"
              min={1}
              max={30}
              {...form.register('holdMinutes', { valueAsNumber: true })}
            />
          </Field>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <Button type="submit" loading={save.isPending} className="self-start">
              {tc('save')}
            </Button>
            {save.isSuccess && <Alert tone="success">{tc('saved')}</Alert>}
            {save.isError && <Alert tone="danger">{errorMessage(save.error)}</Alert>}
          </div>
        </form>
      </CardBody>
    </Card>
  );
}
