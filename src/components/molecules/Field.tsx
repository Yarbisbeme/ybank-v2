'use client';

import { createContext, forwardRef, useContext } from 'react';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';

export interface FieldProps {
  label: string;
  htmlFor?: string;
  hint?: string;
  error?: string;
  required?: boolean;
  /**
   * Marks the few fields that can stay empty. Most YBank fields are required, so the label says
   * "Opcional" on the exceptions instead of starring every other field (owner 2026-12-17).
   */
  optional?: boolean;
  children: React.ReactNode;
  className?: string;
}

interface FieldControlContext {
  controlId: string;
  labelId: string;
  /** Id of the hint or error under the control, when one is shown. */
  messageId?: string;
  required: boolean;
}

const FieldContext = createContext<FieldControlContext | null>(null);

/**
 * What the enclosing Field tells the control whose id it labels: the visible label's id, the
 * message that describes it and whether it is required. The label shows no mark for required
 * fields, so the control itself has to say it is required.
 */
export function useFieldControl(controlId: string | undefined) {
  const field = useContext(FieldContext);
  if (!field || !controlId || field.controlId !== controlId) return null;
  return field;
}

/** Joins aria-describedby ids, dropping empty ones. */
export function describedBy(...ids: (string | undefined)[]) {
  const joined = ids.filter(Boolean).join(' ');
  return joined || undefined;
}

/** Form field wrapper with sentence-case label, optional hint, and accessible error. */
export function Field({
  label,
  htmlFor,
  hint,
  error,
  required = false,
  optional = false,
  children,
  className,
}: FieldProps) {
  const t = useTranslations('common');
  const message = error ?? hint;
  const labelId = htmlFor ? `${htmlFor}-label` : undefined;
  const messageId = htmlFor && message ? `${htmlFor}-message` : undefined;
  const context: FieldControlContext | null =
    htmlFor && labelId ? { controlId: htmlFor, labelId, messageId, required } : null;

  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <label id={labelId} htmlFor={htmlFor} className="label text-ink-2">
        {label}
        {optional ? (
          <span className="ml-1.5 font-normal text-ink-3" data-testid={htmlFor ? `${htmlFor}-optional` : undefined}>
            {t('optional')}
          </span>
        ) : null}
      </label>
      <FieldContext.Provider value={context}>{children}</FieldContext.Provider>
      {error ? (
        <p
          id={messageId}
          role="alert"
          className="small text-debit"
          data-testid={htmlFor ? `${htmlFor}-error` : undefined}
        >
          {error}
        </p>
      ) : hint ? (
        <p id={messageId} className="small text-ink-2" data-testid={htmlFor ? `${htmlFor}-hint` : undefined}>
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export interface TextInputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  invalid?: boolean;
}

/** Flat YBank 2.0 text input with 1px hairline border and focus ring. */
export const TextInput = forwardRef<HTMLInputElement, TextInputProps>(
  ({ className, invalid = false, type = 'text', ...props }, ref) => {
    const field = useFieldControl(props.id);
    return (
      <input
        ref={ref}
        type={type}
        aria-invalid={invalid || undefined}
        aria-required={field?.required || undefined}
        className={cn(
          'h-10 w-full rounded-control bg-surface border px-3 body text-ink placeholder:text-ink-3 transition-colors duration-150 focus:border-action focus:outline-none disabled:opacity-50 disabled:cursor-not-allowed',
          invalid ? 'border-debit' : 'border-line-strong',
          className,
        )}
        {...props}
        aria-describedby={describedBy(field?.messageId, props['aria-describedby'])}
      />
    );
  },
);

TextInput.displayName = 'TextInput';
