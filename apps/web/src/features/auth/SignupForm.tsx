'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { Eye, EyeOff } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState, useSyncExternalStore } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { z } from 'zod';

import {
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
import { Checkbox, Input, InputGroup } from '@/components/ui/Input';
import { Link, useRouter } from '@/i18n/navigation';
import { api } from '@/lib/api/client';
import { cn } from '@/lib/cn';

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

/** This site's host, read in the browser so the hint shows the clinic's real booking link. */
const getHost = () => window.location.host;
const noSubscribe = () => () => {};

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
  const [showPassword, setShowPassword] = useState(false);
  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: { acceptTerms: false },
  });
  const { errors, isSubmitting } = form.formState;
  const slug = useWatch({ control: form.control, name: 'slug' });
  const host = useSyncExternalStore(noSubscribe, getHost, () => null);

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

  const groupTitle = 'text-sm font-semibold text-ink';

  return (
    <>
      <AuthHeading
        title={t('title')}
        subtitle={t('subtitle', { days: TRIAL_DAYS, plan: t(`plan.${TRIAL_PLAN}`) })}
      />
      <p className="-mt-3 mb-6 text-sm text-ink-muted">
        {t('haveAccount')}{' '}
        <Link href="/login" className="font-medium text-brand-700 hover:underline">
          {t('signIn')}
        </Link>
      </p>
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-6">
        {error ? <Alert tone="danger">{errorMessage(error)}</Alert> : null}
        <fieldset className="min-w-0">
          <legend className={cn(groupTitle, 'mb-4')}>{t('groupClinic')}</legend>
          <div className="flex flex-col gap-4">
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
              hint={slug ? t('slugHint', { url: `${host ?? ''}/h/${slug}` }) : t('slugHintEmpty')}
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
          </div>
        </fieldset>
        <hr className="border-line" />
        <fieldset className="min-w-0">
          <legend className={cn(groupTitle, 'mb-4')}>{t('groupYou')}</legend>
          <div className="flex flex-col gap-4">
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
              <InputGroup
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                {...form.register('password')}
                end={
                  <button
                    type="button"
                    onClick={() => setShowPassword((s) => !s)}
                    aria-pressed={showPassword}
                    aria-label={t(showPassword ? 'hidePassword' : 'showPassword')}
                    className="flex w-11 shrink-0 items-center justify-center text-ink-muted hover:text-ink focus-visible:ring-offset-0 focus-visible:ring-inset"
                  >
                    {showPassword ? (
                      <EyeOff aria-hidden="true" className="size-4" />
                    ) : (
                      <Eye aria-hidden="true" className="size-4" />
                    )}
                  </button>
                }
              />
            </Field>
          </div>
        </fieldset>
        <div>
          <Checkbox
            id="acceptTerms"
            label={t('terms')}
            labelClassName="font-normal"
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
        <Button type="submit" loading={isSubmitting}>
          {t('submit')}
        </Button>
      </form>
    </>
  );
}
