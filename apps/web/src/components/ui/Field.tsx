import { useTranslations } from 'next-intl';
import { cloneElement, isValidElement, type ReactElement } from 'react';

interface FieldProps {
  id: string;
  label: string;
  hint?: string | undefined;
  error?: string | undefined;
  required?: boolean;
  children: ReactElement<Record<string, unknown>>;
}

/** Label + control + hint + error, wired together with ids and aria attributes. */
export function Field({ id, label, hint, error, required, children }: FieldProps) {
  const t = useTranslations('common');
  const describedBy = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ');
  const control = isValidElement(children)
    ? cloneElement(children, {
        id,
        'aria-invalid': error ? true : undefined,
        'aria-describedby': describedBy || undefined,
        'aria-required': required || undefined,
      })
    : children;

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium text-ink">
        {label}
        {required ? (
          <span className="text-danger" aria-hidden="true">
            {' '}
            *
          </span>
        ) : null}
        {required && <span className="sr-only"> ({t('required')})</span>}
      </label>
      {control}
      {hint && !error && (
        <p id={`${id}-hint`} className="text-sm break-words text-ink-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
