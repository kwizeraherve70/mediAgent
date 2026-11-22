'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { UserPlus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useForm } from 'react-hook-form';

import {
  INVITABLE_ROLES,
  inviteStaffSchema,
  STAFF_ROLES,
  type InviteStaffInput,
  type StaffRole,
} from '@mediagent/shared';

import { StaffStatusBadge } from '@/components/common/StaffStatusBadge';
import { ErrorState, LoadingState } from '@/components/common/States';
import { useErrorMessage } from '@/components/common/useErrorMessage';
import { useFieldError } from '@/components/common/useFieldError';
import { Alert } from '@/components/ui/Alert';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Dialog } from '@/components/ui/Dialog';
import { Field } from '@/components/ui/Field';
import { Input, Select } from '@/components/ui/Input';
import { Table, Td, Th } from '@/components/ui/Table';
import { useAuth } from '@/features/auth/AuthProvider';

import { useInviteStaff, useResendInvitation, useStaff, useUpdateStaff } from './api';

export function StaffManager() {
  const t = useTranslations('admin.staff');
  const tr = useTranslations('roles');
  const errorMessage = useErrorMessage();
  const { state } = useAuth();
  const myId = state.status === 'authenticated' ? state.profile.id : null;
  const staff = useStaff();
  const update = useUpdateStaff();
  const resend = useResendInvitation();
  const [inviting, setInviting] = useState(false);

  return (
    <>
      <div className="mb-4 flex justify-end">
        <Button onClick={() => setInviting(true)}>
          <UserPlus aria-hidden="true" className="size-4" />
          {t('invite')}
        </Button>
      </div>
      <div aria-live="polite" className="mb-4 flex flex-col gap-2 empty:hidden">
        {update.isError && <Alert tone="danger">{errorMessage(update.error)}</Alert>}
        {resend.isError && <Alert tone="danger">{errorMessage(resend.error)}</Alert>}
        {resend.isSuccess && <Alert tone="success">{t('resent')}</Alert>}
      </div>
      <Card>
        {staff.isPending ? (
          <div className="px-6">
            <LoadingState />
          </div>
        ) : staff.isError ? (
          <div className="px-6">
            <ErrorState error={staff.error} onRetry={() => void staff.refetch()} />
          </div>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>{t('fullName')}</Th>
                <Th>{t('role')}</Th>
                <Th className="hidden sm:table-cell">{t('status')}</Th>
                <Th className="text-right">{t('actions')}</Th>
              </tr>
            </thead>
            <tbody>
              {staff.data.map((member) => (
                <tr key={member.userId}>
                  <Td>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{member.fullName}</span>
                      {member.userId === myId && <Badge tone="brand">{t('you')}</Badge>}
                      {member.hasDoctorProfile && <Badge tone="info">{t('doctorProfile')}</Badge>}
                    </div>
                    <p className="text-ink-muted">{member.email}</p>
                  </Td>
                  <Td>
                    <label>
                      <span className="sr-only">
                        {t('role')}: {member.fullName}
                      </span>
                      <Select
                        value={member.role}
                        disabled={update.isPending || member.status === 'INACTIVE'}
                        onChange={(e) =>
                          update.mutate({
                            userId: member.userId,
                            body: { role: e.target.value as StaffRole },
                          })
                        }
                        className="min-h-9 w-auto"
                      >
                        {STAFF_ROLES.map((role) => (
                          <option key={role} value={role}>
                            {tr(role)}
                          </option>
                        ))}
                      </Select>
                    </label>
                  </Td>
                  <Td className="hidden sm:table-cell">
                    <StaffStatusBadge status={member.status} />
                  </Td>
                  <Td className="text-right">
                    <div className="flex flex-wrap justify-end gap-1">
                      {member.status === 'INVITED' && (
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={resend.isPending}
                          onClick={() => resend.mutate(member.userId)}
                        >
                          {t('resend')}
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={update.isPending}
                        onClick={() =>
                          update.mutate({
                            userId: member.userId,
                            body: { isActive: member.status === 'INACTIVE' },
                          })
                        }
                      >
                        {member.status === 'INACTIVE' ? t('reactivate') : t('deactivate')}
                        <span className="sr-only">: {member.fullName}</span>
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
        open={inviting}
        onClose={() => setInviting(false)}
        title={t('inviteTitle')}
        description={t('inviteHint')}
      >
        <InviteForm onDone={() => setInviting(false)} />
      </Dialog>
    </>
  );
}

function InviteForm({ onDone }: { onDone: () => void }) {
  const t = useTranslations('admin.staff');
  const tr = useTranslations('roles');
  const tc = useTranslations('common.actions');
  const v = useTranslations('validation');
  const fieldError = useFieldError();
  const errorMessage = useErrorMessage();
  const invite = useInviteStaff();
  const form = useForm<InviteStaffInput>({
    resolver: zodResolver(inviteStaffSchema),
    defaultValues: { email: '', fullName: '', role: 'RECEPTIONIST' },
  });
  const { errors } = form.formState;

  return (
    <form
      onSubmit={form.handleSubmit((values) => invite.mutate(values, { onSuccess: onDone }))}
      noValidate
      className="flex flex-col gap-4"
    >
      {invite.isError && <Alert tone="danger">{errorMessage(invite.error)}</Alert>}
      <Field
        id="invite-email"
        label={t('email')}
        required
        error={fieldError(errors.email, { invalid_format: v('email') })}
      >
        <Input type="email" autoComplete="off" {...form.register('email')} />
      </Field>
      <Field id="invite-name" label={t('fullName')} required error={fieldError(errors.fullName)}>
        <Input autoComplete="off" {...form.register('fullName')} />
      </Field>
      <Field id="invite-role" label={t('role')} required>
        <Select {...form.register('role')}>
          {INVITABLE_ROLES.map((role) => (
            <option key={role} value={role}>
              {tr(role)}
            </option>
          ))}
        </Select>
      </Field>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onDone}>
          {tc('cancel')}
        </Button>
        <Button type="submit" loading={invite.isPending}>
          {t('invite')}
        </Button>
      </div>
    </form>
  );
}
