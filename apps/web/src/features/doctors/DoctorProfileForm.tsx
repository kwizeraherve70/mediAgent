'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useTranslations } from 'next-intl';
import { useForm } from 'react-hook-form';
import { z } from 'zod';

import type { DoctorDto } from '@mediagent/shared';

import { useErrorMessage } from '@/components/common/useErrorMessage';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';

import { useUpdateDoctor } from './api';
import { DoctorSettingsFields, type DoctorSettingsValues } from './DoctorFields';

const schema = z.object({
  departmentId: z.uuid().nullable(),
  title: z.string().trim().min(2).max(100),
  bio: z.string().trim().max(1000),
  slotMinutes: z.number().int().min(5).max(240).multipleOf(5),
  maxDailyBookings: z.number().int().min(1).max(200).nullable(),
  minNoticeMinutes: z.number().int().min(0).max(10_080),
  requiresApproval: z.boolean(),
  isBookable: z.boolean(),
});

export function DoctorProfileForm({ doctor }: { doctor: DoctorDto }) {
  const t = useTranslations('admin.doctors');
  const tc = useTranslations('common.actions');
  const errorMessage = useErrorMessage();
  const update = useUpdateDoctor(doctor.id);
  const form = useForm<DoctorSettingsValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      departmentId: doctor.departmentId,
      title: doctor.title,
      bio: doctor.bio ?? '',
      slotMinutes: doctor.slotMinutes,
      maxDailyBookings: doctor.maxDailyBookings,
      minNoticeMinutes: doctor.minNoticeMinutes,
      requiresApproval: doctor.requiresApproval,
      isBookable: doctor.isBookable,
    },
  });

  return (
    <Card>
      <CardHeader title={t('profileTitle')} />
      <CardBody>
        <form
          onSubmit={form.handleSubmit((values) => update.mutate(values))}
          noValidate
          className="flex flex-col gap-4"
        >
          <DoctorSettingsFields register={form.register} errors={form.formState.errors} />
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <Button type="submit" loading={update.isPending} className="self-start">
              {tc('save')}
            </Button>
            {update.isSuccess && <Alert tone="success">{tc('saved')}</Alert>}
            {update.isError && <Alert tone="danger">{errorMessage(update.error)}</Alert>}
          </div>
        </form>
      </CardBody>
    </Card>
  );
}
