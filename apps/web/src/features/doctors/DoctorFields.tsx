'use client';

import { useTranslations } from 'next-intl';
import type { FieldErrors, UseFormRegister } from 'react-hook-form';

import { useFieldError } from '@/components/common/useFieldError';
import { Field } from '@/components/ui/Field';
import { Checkbox, Input, Select, Textarea } from '@/components/ui/Input';
import { useDepartments } from '@/features/departments/api';

/** Form values shared by "create doctor" and "edit doctor profile". */
export interface DoctorSettingsValues {
  departmentId: string | null;
  title: string;
  bio: string;
  slotMinutes: number;
  maxDailyBookings: number | null;
  minNoticeMinutes: number;
  requiresApproval: boolean;
  isBookable: boolean;
}

export function DoctorSettingsFields<T extends DoctorSettingsValues>({
  register,
  errors,
}: {
  register: UseFormRegister<T>;
  errors: FieldErrors<T>;
}) {
  const t = useTranslations('admin.doctors');
  const v = useTranslations('validation');
  const tc = useTranslations('common');
  const fieldError = useFieldError();
  const departments = useDepartments();
  // Narrow helpers: these field names exist on every T.
  const reg = register as unknown as UseFormRegister<DoctorSettingsValues>;
  const err = errors as FieldErrors<DoctorSettingsValues>;
  const numberError = (e: Parameters<typeof fieldError>[0]) =>
    fieldError(e, {
      invalid_type: v('number'),
      too_small: v('invalid'),
      too_big: v('invalid'),
      not_multiple_of: v('invalid'),
    });

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field id="title" label={t('titleField')} required error={fieldError(err.title)}>
        <Input placeholder={t('titlePlaceholder')} {...reg('title')} />
      </Field>
      <Field id="departmentId" label={t('department')}>
        {/* Register only once the options exist: a select registered before its options load
            falls back to the first option, and saving would silently clear the department. */}
        {departments.data ? (
          <Select
            {...reg('departmentId', {
              setValueAs: (value: string) => (value === '' ? null : value),
            })}
          >
            <option value="">{t('noDepartment')}</option>
            {departments.data.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </Select>
        ) : (
          <Select disabled>
            <option>{tc('states.loading')}</option>
          </Select>
        )}
      </Field>
      <div className="sm:col-span-2">
        <Field id="bio" label={t('bio')} error={fieldError(err.bio)}>
          <Textarea {...reg('bio')} />
        </Field>
      </div>
      <Field
        id="slotMinutes"
        label={t('slotMinutes')}
        required
        error={numberError(err.slotMinutes)}
      >
        <Input
          type="number"
          inputMode="numeric"
          min={5}
          max={240}
          step={5}
          {...reg('slotMinutes', { valueAsNumber: true })}
        />
      </Field>
      <Field
        id="minNoticeMinutes"
        label={t('minNoticeMinutes')}
        required
        error={numberError(err.minNoticeMinutes)}
      >
        <Input
          type="number"
          inputMode="numeric"
          min={0}
          step={15}
          {...reg('minNoticeMinutes', { valueAsNumber: true })}
        />
      </Field>
      <Field
        id="maxDailyBookings"
        label={t('maxDailyBookings')}
        hint={t('maxDailyHint')}
        error={numberError(err.maxDailyBookings)}
      >
        <Input
          type="number"
          inputMode="numeric"
          min={1}
          max={200}
          {...reg('maxDailyBookings', {
            setValueAs: (value: string) => (value === '' ? null : Number(value)),
          })}
        />
      </Field>
      <div className="flex flex-col gap-4 sm:col-span-2">
        <Checkbox
          id="requiresApproval"
          label={t('requiresApproval')}
          hint={t('requiresApprovalHint')}
          {...reg('requiresApproval')}
        />
        <Checkbox id="isBookable" label={t('isBookable')} {...reg('isBookable')} />
      </div>
    </div>
  );
}
