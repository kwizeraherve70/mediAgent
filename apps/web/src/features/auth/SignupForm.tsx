'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { z } from 'zod';

import {
  PLANS,
  TRIAL_DAYS,
  TRIAL_PLAN,
  signupSchema,
  type AccessTokenResponse,
  type Locale,
} from '@mediagent/shared';

import { useErrorMessage } from '@/components/common/useErrorMessage';
import { useFieldError } from '@/components/common/useFieldError';
import { AuthHeading } from '@/components/layout/AuthLayout';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Field } from '@/components/ui/Field';
import { Checkbox, Input } from '@/components/ui/Input';
import { Link, useRouter } from '@/i18n/navigation';
import { api } from '@/lib/api/client';

import { useAuth } from './AuthProvider';

/** "Kigali Family Clinic" → "kigali-family-clinic" (the patient page's web address). */
export function slugify(name: string) {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');
}

const formSchema = signupSchema.omit({ locale: true, acceptTerms: true }).extend({
  acceptTerms: z.boolean().refine((v) => v, 'required'),
});
type FormValues = z.input<typeof formSchema>;

/** Self-serve sign-up: a new hospital on a free trial and its first admin. */
export function SignupForm() {
  const t = useTranslations('auth.signup');
  const v = useTranslations('validation');
  const locale = useLocale() as Locale;
  const fieldError = useFieldError();
  const errorMessage = useErrorMessage();
  const { startSession } = useAuth();
  const router = useRouter();
  const [error, setError] = useState<unknown>(null);
  const [slugEdited, setSlugEdited] = useState(false);
  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: { acceptTerms: false },
  });
  const { errors, isSubmitting } = form.formState;
  const slug = useWatch({ control: form.control, name: 'slug' });

  const onSubmit = form.handleSubmit(async (values) => {
    setError(null);
    try {
      const session = await api<AccessTokenResponse>('/auth/signup', {
        method: 'POST',
        body: { ...values, acceptTerms: true, locale },
        auth: false,
      });
      await startSession(session);
      router.replace('/dashboard/admin/setup');
    } catch (err) {
      setError(err);
    }
  });

  const nameField = form.register('hospitalName');
  const slugField = form.register('slug');

  return (
    <>
      <AuthHeading
        title={t('title')}
        subtitle={t('subtitle', { days: TRIAL_DAYS, plan: t(`plan.${TRIAL_PLAN}`) })}
      />
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        {error ? <Alert tone="danger">{errorMessage(error)}</Alert> : null}
        <Field
          id="hospitalName"
          label={t('hospitalName')}
          required
          error={fieldError(errors.hospitalName, { too_small: v('required') })}
        >
          <Input
            autoComplete="organization"
            {...nameField}
            onChange={(e) => {
              void nameField.onChange(e);
              if (!slugEdited) {
                form.setValue('slug', slugify(e.target.value), { shouldValidate: false });
              }
            }}
          />
        </Field>
        <Field
          id="slug"
          label={t('slug')}
          hint={t('slugHint', { url: `…/h/${slug || 'your-clinic'}` })}
          required
          error={fieldError(errors.slug, {
            invalid_format: t('slugInvalid'),
            too_small: t('slugInvalid'),
            custom: t('slugReserved'),
          })}
        >
          <Input
            autoCapitalize="none"
            spellCheck={false}
            {...slugField}
            onChange={(e) => {
              setSlugEdited(true);
              void slugField.onChange(e);
            }}
          />
        </Field>
        <Field
          id="fullName"
          label={t('fullName')}
          required
          error={fieldError(errors.fullName, { too_small: v('required') })}
        >
          <Input autoComplete="name" {...form.register('fullName')} />
        </Field>
        <Field
          id="email"
          label={t('email')}
          required
          error={fieldError(errors.email, { invalid_format: v('email') })}
        >
          <Input type="email" autoComplete="email" {...form.register('email')} />
        </Field>
        <Field
          id="password"
          label={t('password')}
          hint={t('passwordHint')}
          required
          error={fieldError(errors.password, { too_small: v('passwordLength') })}
        >
          <Input type="password" autoComplete="new-password" {...form.register('password')} />
        </Field>
        <div>
          <Checkbox
            id="acceptTerms"
            label={t('terms')}
            hint={t('termsHint')}
            aria-invalid={errors.acceptTerms ? true : undefined}
            {...form.register('acceptTerms')}
          />
          {errors.acceptTerms && (
            <p className="mt-1 text-sm text-danger" role="alert">
              {t('termsRequired')}
            </p>
          )}
        </div>
        <p className="text-sm text-ink-muted">
          {t('limits', {
            doctors: PLANS[TRIAL_PLAN].maxDoctors ?? 0,
            conversations: PLANS[TRIAL_PLAN].monthlyConversations,
          })}
        </p>
        <Button type="submit" loading={isSubmitting}>
          {t('submit')}
        </Button>
        <p className="text-sm text-ink-muted">
          {t('haveAccount')}{' '}
          <Link href="/login" className="font-medium text-brand-700 hover:underline">
            {t('signIn')}
          </Link>
        </p>
      </form>
    </>
  );
}
