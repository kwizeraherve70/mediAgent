'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';

import type { DepartmentDto } from '@mediagent/shared';

import { EmptyState, ErrorState, LoadingState } from '@/components/common/States';
import { useErrorMessage } from '@/components/common/useErrorMessage';
import { useFieldError } from '@/components/common/useFieldError';
import { Alert } from '@/components/ui/Alert';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Dialog } from '@/components/ui/Dialog';
import { Field } from '@/components/ui/Field';
import { Checkbox, Input, Textarea } from '@/components/ui/Input';
import { Table, Td, Th } from '@/components/ui/Table';

import { useCreateDepartment, useDepartments, useUpdateDepartment } from './api';

const formSchema = z.object({
  name: z.string().trim().min(2).max(100),
  description: z.string().trim().max(1000),
  keywords: z.string().max(2000),
  sortOrder: z.number().int().min(0).max(1000),
});
type FormValues = z.infer<typeof formSchema>;

const toKeywords = (text: string) =>
  text
    .split(',')
    .map((k) => k.trim())
    .filter(Boolean);

export function DepartmentsManager() {
  const t = useTranslations('admin.departments');
  const tc = useTranslations('common.actions');
  const tDoctors = useTranslations('admin.doctors');
  const [showInactive, setShowInactive] = useState(false);
  const departments = useDepartments({ includeInactive: showInactive });
  const update = useUpdateDepartment();
  const [editing, setEditing] = useState<DepartmentDto | 'new' | null>(null);

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Checkbox
          id="show-inactive"
          label={t('showInactive')}
          checked={showInactive}
          onChange={(e) => setShowInactive(e.target.checked)}
        />
        <Button onClick={() => setEditing('new')}>
          <Plus aria-hidden="true" className="size-4" />
          {t('add')}
        </Button>
      </div>

      <Card>
        {departments.isPending ? (
          <div className="px-6">
            <LoadingState />
          </div>
        ) : departments.isError ? (
          <div className="px-6">
            <ErrorState error={departments.error} onRetry={() => void departments.refetch()} />
          </div>
        ) : departments.data.length === 0 ? (
          <EmptyState action={<Button onClick={() => setEditing('new')}>{t('add')}</Button>}>
            {t('empty')}
          </EmptyState>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>{t('name')}</Th>
                <Th className="hidden md:table-cell">{t('keywords')}</Th>
                <Th>{tDoctors('title')}</Th>
                <Th className="text-right">
                  <span className="sr-only">{tc('edit')}</span>
                </Th>
              </tr>
            </thead>
            <tbody>
              {departments.data.map((department) => (
                <tr key={department.id}>
                  <Td>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{department.name}</span>
                      {!department.isActive && <Badge>{t('inactive')}</Badge>}
                    </div>
                    {department.description && (
                      <p className="mt-1 line-clamp-2 text-ink-muted">{department.description}</p>
                    )}
                  </Td>
                  <Td className="hidden md:table-cell">
                    <div className="flex flex-wrap gap-1">
                      {department.serviceKeywords.slice(0, 6).map((keyword) => (
                        <Badge key={keyword} tone="brand">
                          {keyword}
                        </Badge>
                      ))}
                    </div>
                  </Td>
                  <Td className="whitespace-nowrap text-ink-muted">
                    {t('doctors', { count: department.doctorCount })}
                  </Td>
                  <Td className="text-right">
                    <div className="flex justify-end gap-1">
                      <Button variant="ghost" size="sm" onClick={() => setEditing(department)}>
                        {tc('edit')}
                        <span className="sr-only">: {department.name}</span>
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={update.isPending}
                        onClick={() =>
                          update.mutate({
                            id: department.id,
                            body: { isActive: !department.isActive },
                          })
                        }
                      >
                        {department.isActive ? t('deactivate') : t('activate')}
                        <span className="sr-only">: {department.name}</span>
                      </Button>
                    </div>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      <Dialog
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={editing === 'new' ? t('createTitle') : t('editTitle')}
      >
        {editing !== null && (
          <DepartmentForm
            department={editing === 'new' ? null : editing}
            onDone={() => setEditing(null)}
          />
        )}
      </Dialog>
    </>
  );
}

function DepartmentForm({
  department,
  onDone,
}: {
  department: DepartmentDto | null;
  onDone: () => void;
}) {
  const t = useTranslations('admin.departments');
  const tc = useTranslations('common.actions');
  const fieldError = useFieldError();
  const errorMessage = useErrorMessage();
  const create = useCreateDepartment();
  const update = useUpdateDepartment();
  const mutation = department ? update : create;

  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      name: department?.name ?? '',
      description: department?.description ?? '',
      keywords: department?.serviceKeywords.join(', ') ?? '',
      sortOrder: department?.sortOrder ?? 0,
    },
  });
  const { errors } = form.formState;

  const onSubmit = form.handleSubmit((values) => {
    const body = {
      name: values.name,
      description: values.description,
      serviceKeywords: toKeywords(values.keywords),
      sortOrder: values.sortOrder,
    };
    if (department) update.mutate({ id: department.id, body }, { onSuccess: onDone });
    else create.mutate(body, { onSuccess: onDone });
  });

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      {mutation.isError && <Alert tone="danger">{errorMessage(mutation.error)}</Alert>}
      <Field id="dept-name" label={t('name')} required error={fieldError(errors.name)}>
        <Input {...form.register('name')} />
      </Field>
      <Field
        id="dept-description"
        label={t('descriptionLabel')}
        error={fieldError(errors.description)}
      >
        <Textarea {...form.register('description')} />
      </Field>
      <Field
        id="dept-keywords"
        label={t('keywords')}
        hint={t('keywordsHint')}
        error={fieldError(errors.keywords)}
      >
        <Input {...form.register('keywords')} />
      </Field>
      <Field id="dept-sort" label={t('sortOrder')} error={fieldError(errors.sortOrder)}>
        <Input
          type="number"
          inputMode="numeric"
          min={0}
          className="w-32"
          {...form.register('sortOrder', { valueAsNumber: true })}
        />
      </Field>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onDone}>
          {tc('cancel')}
        </Button>
        <Button type="submit" loading={mutation.isPending}>
          {tc('save')}
        </Button>
      </div>
    </form>
  );
}
