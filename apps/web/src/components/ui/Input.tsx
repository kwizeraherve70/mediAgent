import type {
  InputHTMLAttributes,
  ReactNode,
  Ref,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from 'react';

import { cn } from '@/lib/cn';

const control =
  'w-full rounded-lg border border-line bg-surface px-3 text-sm text-ink placeholder:text-ink-muted aria-invalid:border-danger disabled:bg-canvas disabled:text-ink-muted';

export function Input({
  className,
  ref,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { ref?: Ref<HTMLInputElement> }) {
  return <input ref={ref} className={cn(control, 'min-h-11', className)} {...props} />;
}

/**
 * An input inside one bordered box with a control after it (e.g. show password). The box shows
 * the focus ring, so it isn't clipped.
 */
export function InputGroup({
  className,
  ref,
  end,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & {
  ref?: Ref<HTMLInputElement>;
  end?: ReactNode;
}) {
  return (
    <div
      className={cn(
        'flex min-h-11 w-full items-stretch overflow-hidden rounded-lg border border-line bg-surface has-[input:focus-visible]:ring-2 has-[input:focus-visible]:ring-brand-700 has-[input:focus-visible]:ring-offset-2 has-[input[aria-invalid=true]]:border-danger',
        className,
      )}
    >
      <input
        ref={ref}
        className="min-w-0 flex-1 bg-transparent px-3 text-sm text-ink placeholder:text-ink-muted focus-visible:ring-0"
        {...props}
      />
      {end}
    </div>
  );
}

export function Textarea({
  className,
  ref,
  ...props
}: TextareaHTMLAttributes<HTMLTextAreaElement> & { ref?: Ref<HTMLTextAreaElement> }) {
  return <textarea ref={ref} className={cn(control, 'min-h-24 py-2', className)} {...props} />;
}

export function Select({
  className,
  ref,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement> & { ref?: Ref<HTMLSelectElement> }) {
  return <select ref={ref} className={cn(control, 'min-h-11', className)} {...props} />;
}

export function Checkbox({
  className,
  label,
  hint,
  ref,
  id,
  labelClassName,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & {
  label: string;
  hint?: string;
  ref?: Ref<HTMLInputElement>;
  /** Defaults to `font-medium`; long consent sentences read better in normal weight. */
  labelClassName?: string;
}) {
  return (
    <div className={cn('flex items-start gap-3', className)}>
      <input
        ref={ref}
        id={id}
        type="checkbox"
        className="mt-0.5 size-5 shrink-0 rounded border-line accent-brand-700"
        aria-describedby={hint ? `${id}-hint` : undefined}
        {...props}
      />
      <div>
        <label htmlFor={id} className={cn('text-sm text-ink', labelClassName ?? 'font-medium')}>
          {label}
        </label>
        {hint && (
          <p id={`${id}-hint`} className="text-sm text-ink-muted">
            {hint}
          </p>
        )}
      </div>
    </div>
  );
}
