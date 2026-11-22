'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';

import { emailSchema, phoneE164Schema } from '@mediagent/shared';

import { StaffStatusBadge } from '@/components/common/StaffStatusBadge';
import { EmptyState, ErrorState, LoadingState } from '@/components/common/States';
import { useErrorMessage } from '@/components/common/useErrorMessage';
import { useFieldError } from '@/components/common/useFieldError';
import { Alert } from '@/components/ui/Alert';
import { Badge } from '@/components/ui/Badge';
import { Button, buttonClasses } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Dialog } from '@/components/ui/Dialog';
import { Field } from '@/components/ui/Field';
import { Input } from '@/components/ui/Input';
import { Table, Td, Th } from '@/components/ui/Table';
import { Link, useRouter } from '@/i18n/navigation';

import { useCreateDoctor, useDoctors } from './api';
import { DoctorSettingsFields, type DoctorSettingsValues } from './DoctorFields';

export function DoctorsList() {
  const t = useTranslations('admin.doctors');
  const doctors = useDoctors();
  const [creating, setCreating] = useState(false);

  return (
    <>
      <div className="mb-4 flex justify-end">
        <Button onClick={() => setCreating(true)}>
          <Plus aria-hidden="true" className="size-4" />
          {t('add')}
        </Button>
      </div>
      <Card>
        {doctors.isPending ? (
          <div className="px-6">
            <LoadingState />
          </div>
        ) : doctors.isError ? (
          <div className="px-6">
            <ErrorState error={doctors.error} onRetry={() => void doctors.refetch()} />
          </div>
        ) : doctors.data.length === 0 ? (
          <EmptyState action={<Button onClick={() => setCreating(true)}>{t('add')}</Button>}>
            {t('empty')}
          </EmptyState>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>{t('fullName')}</Th>
                <Th className="hidden md:table-cell">{t('department')}</Th>
                <Th className="hidden sm:table-cell">{t('slotMinutes')}</Th>
                <Th className="text-right">
                  <span className="sr-only">{t('open')}</span>
                </Th>
              </tr>
            </thead>
            <tbody>
              {doctors.data.map((doctor) => (
                <tr key={doctor.id}>
                  <Td>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{doctor.fullName}</span>
                      {doctor.accountStatus !== 'ACTIVE' && (
                        <StaffStatusBadge status={doctor.accountStatus} />
                      )}
                      {!doctor.isBookable && <Badge>{t('notBookable')}</Badge>}
                    </div>
                    <p className="text-ink-muted">{doctor.title}</p>
                  </Td>
                  <Td className="hidden md:table-cell">{doctor.departmentName ?? '—'}</Td>
                  <Td className="hidden tabular-nums sm:table-cell">{doctor.slotMinutes}</Td>
                  <Td className="text-right">
                    <Link
                      href={`/dashboard/admin/doctors/${doctor.id}`}
                      className={buttonClasses('secondary', 'sm')}
                    >
                      {t('open')}
                      <span className="sr-only">: {doctor.fullName}</span>
                    </Link>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
      <Dialog
        open={creating}
        onClose={() => setCreating(false)}
        title={t('createTitle')}
        description={t('createHint')}
      >
        <CreateDoctorForm onDone={() => setCreating(false)} />
      </Dialog>
    </>
  );
}

const createSchema = z.object({
  email: emailSchema,
  fullName: z.string().trim().min(2).max(120),
  phone: z.union([z.literal(''), phoneE164Schema]),
  departmentId: z.uuid().nullable(),
  title: z.string().trim().min(2).max(100),
  bio: z.string().trim().max(1000),
  slotMinutes: z.number().int().min(5).max(240).multipleOf(5),
  maxDailyBookings: z.number().int().min(1).max(200).nullable(),
  minNoticeMinutes: z.number().int().min(0).max(10_080),
  requiresApproval: z.boolean(),
  isBookable: z.boolean(),
});
type CreateValues = z.infer<typeof createSchema> & DoctorSettingsValues;

function CreateDoctorForm({ onDone }: { onDone: () => void }) {
  const t = useTranslations('admin.doctors');
  const tc = useTranslations('common.actions');
  const v = useTranslations('validation');
  const fieldError = useFieldError();
  const errorMessage = useErrorMessage();
  const router = useRouter();
  const create = useCreateDoctor();

  const form = useForm<CreateValues>({
    resolver: zodResolver(createSchema),
    defaultValues: {
      email: '',
      fullName: '',
      phone: '',
      departmentId: null,
      title: '',
      bio: '',
      slotMinutes: 30,
      maxDailyBookings: null,
      minNoticeMinutes: 120,
      requiresApproval: false,
      isBookable: true,
    },
  });
  const { errors } = form.formState;

  const onSubmit = form.handleSubmit(({ phone, ...values }) =>
    create.mutate(
      { ...values, ...(phone && { phone }) },
      {
        onSuccess: (doctor) => {
          onDone();
          router.push(`/dashboard/admin/doctors/${doctor.id}`);
        },
      },
    ),
  );

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      {create.isError && <Alert tone="danger">{errorMessage(create.error)}</Alert>}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          id="email"
          label={t('email')}
          required
          error={fieldError(errors.email, { invalid_format: v('email') })}
        >
          <Input type="email" autoComplete="off" {...form.register('email')} />
        </Field>
        <Field id="fullName" label={t('fullName')} required error={fieldError(errors.fullName)}>
          <Input autoComplete="off" {...form.register('fullName')} />
        </Field>
        <Field
          id="phone"
          label={t('phone')}
          error={fieldError(errors.phone, {
            invalid_format: v('phone'),
            invalid_union: v('phone'),
          })}
        >
          <Input type="tel" placeholder="+250" {...form.register('phone')} />
        </Field>
      </div>
      <DoctorSettingsFields register={form.register} errors={errors} />
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onDone}>
          {tc('cancel')}
        </Button>
        <Button type="submit" loading={create.isPending}>
          {tc('create')}
        </Button>
      </div>
    </form>
  );
}
