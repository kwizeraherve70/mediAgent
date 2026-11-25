'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';

import { emailSchema, newPasswordSchema, type AccessTokenResponse } from '@mediagent/shared';

import { LoadingState } from '@/components/common/States';
import { useErrorMessage } from '@/components/common/useErrorMessage';
import { useFieldError } from '@/components/common/useFieldError';
import { AuthHeading } from '@/components/layout/AuthLayout';
import { Alert } from '@/components/ui/Alert';
import { Button, buttonClasses } from '@/components/ui/Button';
import { Field } from '@/components/ui/Field';
import { Input } from '@/components/ui/Input';
import { Link, useRouter } from '@/i18n/navigation';
import { api } from '@/lib/api/client';

import { useAuth } from './AuthProvider';

/** Only allow redirects to our own dashboard paths (prevents open redirects via ?next=). */
function safeNext(next: string | undefined): string {
  return next && /^\/(?:[a-z]{2}\/)?dashboard(?:\/[\w\-/]*)?$/.test(next)
    ? next.replace(/^\/[a-z]{2}(?=\/dashboard)/, '')
    : '/dashboard';
}

// ---------------------------------------------------------------- login
const loginSchema = z.object({ email: emailSchema, password: z.string().min(1) });

export function LoginForm({ next }: { next?: string | undefined }) {
  const t = useTranslations('auth.login');
  const v = useTranslations('validation');
  const fieldError = useFieldError();
  const errorMessage = useErrorMessage();
  const { login, state } = useAuth();
  const router = useRouter();
  const [error, setError] = useState<unknown>(null);
  const form = useForm({ resolver: zodResolver(loginSchema) });
  const { errors, isSubmitting } = form.formState;

  useEffect(() => {
    if (state.status === 'authenticated') router.replace(safeNext(next));
  }, [state.status, router, next]);

  const onSubmit = form.handleSubmit(async ({ email, password }) => {
    setError(null);
    try {
      await login(email, password);
    } catch (err) {
      setError(err);
    }
  });

  return (
    <>
      <AuthHeading title={t('title')} subtitle={t('subtitle')} />
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        {error ? <Alert tone="danger">{errorMessage(error)}</Alert> : null}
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
          required
          error={fieldError(errors.password, { too_small: v('required') })}
        >
          <Input type="password" autoComplete="current-password" {...form.register('password')} />
        </Field>
        <Button type="submit" loading={isSubmitting}>
          {t('submit')}
        </Button>
        <Link
          href="/forgot-password"
          className="text-sm font-medium text-brand-700 hover:underline"
        >
          {t('forgot')}
        </Link>
        <p className="text-sm text-ink-muted">
          {t('newClinic')}{' '}
          <Link href="/signup" className="font-medium text-brand-700 hover:underline">
            {t('createAccount')}
          </Link>
        </p>
      </form>
    </>
  );
}

// ---------------------------------------------------------------- forgot password
const forgotSchema = z.object({ email: emailSchema });

export function ForgotPasswordForm() {
  const t = useTranslations('auth.forgot');
  const tLogin = useTranslations('auth.login');
  const v = useTranslations('validation');
  const fieldError = useFieldError();
  const errorMessage = useErrorMessage();
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const form = useForm({ resolver: zodResolver(forgotSchema) });

  const onSubmit = form.handleSubmit(async (body) => {
    setError(null);
    try {
      await api('/auth/password/forgot', { method: 'POST', body, auth: false });
      setSent(true);
    } catch (err) {
      setError(err);
    }
  });

  return (
    <>
      <AuthHeading title={t('title')} subtitle={t('subtitle')} />
      {sent ? (
        <Alert tone="success">{t('sent')}</Alert>
      ) : (
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
          {error ? <Alert tone="danger">{errorMessage(error)}</Alert> : null}
          <Field
            id="email"
            label={tLogin('email')}
            required
            error={fieldError(form.formState.errors.email, { invalid_format: v('email') })}
          >
            <Input type="email" autoComplete="email" {...form.register('email')} />
          </Field>
          <Button type="submit" loading={form.formState.isSubmitting}>
            {t('submit')}
          </Button>
        </form>
      )}
      <Link
        href="/login"
        className="mt-4 inline-block text-sm font-medium text-brand-700 hover:underline"
      >
        {t('backToLogin')}
      </Link>
    </>
  );
}

// ---------------------------------------------------------------- new password (reset + invitation)
const newPasswordFormSchema = z
  .object({ password: newPasswordSchema, confirm: z.string() })
  .refine((v) => v.password === v.confirm, { path: ['confirm'], message: 'mismatch' });

function NewPasswordFields({
  submitLabel,
  onSubmit,
}: {
  submitLabel: string;
  onSubmit: (password: string) => Promise<void>;
}) {
  const t = useTranslations('auth');
  const v = useTranslations('validation');
  const fieldError = useFieldError();
  const errorMessage = useErrorMessage();
  const [error, setError] = useState<unknown>(null);
  const form = useForm({ resolver: zodResolver(newPasswordFormSchema) });
  const { errors, isSubmitting } = form.formState;

  const submit = form.handleSubmit(async ({ password }) => {
    setError(null);
    try {
      await onSubmit(password);
    } catch (err) {
      setError(err);
    }
  });

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      {error ? <Alert tone="danger">{errorMessage(error)}</Alert> : null}
      <Field
        id="password"
        label={t('reset.password')}
        hint={t('passwordHint')}
        required
        error={fieldError(errors.password, { too_small: v('passwordLength') })}
      >
        <Input type="password" autoComplete="new-password" {...form.register('password')} />
      </Field>
      <Field
        id="confirm"
        label={t('reset.confirm')}
        required
        error={fieldError(errors.confirm, { custom: v('passwordMismatch') })}
      >
        <Input type="password" autoComplete="new-password" {...form.register('confirm')} />
      </Field>
      <Button type="submit" loading={isSubmitting}>
        {submitLabel}
      </Button>
    </form>
  );
}

export function ResetPasswordForm({ token }: { token: string | undefined }) {
  const t = useTranslations('auth.reset');
  const tLogin = useTranslations('auth.login');
  const [done, setDone] = useState(false);

  return (
    <>
      <AuthHeading title={t('title')} />
      {!token ? (
        <Alert tone="danger">{t('missingToken')}</Alert>
      ) : done ? (
        <div className="flex flex-col gap-4">
          <Alert tone="success">{t('success')}</Alert>
          <Link href="/login" className={buttonClasses()}>
            {tLogin('submit')}
          </Link>
        </div>
      ) : (
        <NewPasswordFields
          submitLabel={t('submit')}
          onSubmit={async (password) => {
            await api('/auth/password/reset', {
              method: 'POST',
              body: { token, password },
              auth: false,
            });
            setDone(true);
          }}
        />
      )}
    </>
  );
}

export function AcceptInvitationForm({ token }: { token: string | undefined }) {
  const t = useTranslations('auth.invitation');
  const { startSession } = useAuth();
  const router = useRouter();

  return (
    <>
      <AuthHeading title={t('title')} subtitle={t('subtitle')} />
      {!token ? (
        <Alert tone="danger">{t('missingToken')}</Alert>
      ) : (
        <NewPasswordFields
          submitLabel={t('submit')}
          onSubmit={async (password) => {
            const session = await api<AccessTokenResponse>('/auth/invitation/accept', {
              method: 'POST',
              body: { token, password },
              auth: false,
            });
            await startSession(session);
            router.replace('/dashboard');
          }}
        />
      )}
    </>
  );
}

// ---------------------------------------------------------------- verify email
export function VerifyEmailView({ token }: { token: string | undefined }) {
  const t = useTranslations('auth.verify');
  const tc = useTranslations('common.actions');
  const errorMessage = useErrorMessage();
  const [result, setResult] = useState<'pending' | 'success' | unknown>(token ? 'pending' : null);
  const started = useRef(false);

  useEffect(() => {
    if (!token || started.current) return;
    started.current = true; // links are single-use: don't re-submit in Strict Mode
    api('/auth/email/verify', { method: 'POST', body: { token }, auth: false })
      .then(() => setResult('success'))
      .catch((err: unknown) => setResult(err));
  }, [token]);

  return (
    <>
      <AuthHeading title={t('title')} />
      {!token ? (
        <Alert tone="danger">{t('missingToken')}</Alert>
      ) : result === 'pending' ? (
        <LoadingState />
      ) : result === 'success' ? (
        <div className="flex flex-col gap-4">
          <Alert tone="success">{t('success')}</Alert>
          <Link href="/dashboard" className={buttonClasses()}>
            {tc('continue')}
          </Link>
        </div>
      ) : (
        <Alert tone="danger">{errorMessage(result)}</Alert>
      )}
    </>
  );
}
