'use client';

import { useTranslations } from 'next-intl';
import { dbErrorRef, type ErrorRef } from '@/shared/i18n/errors';

/**
 * Words an error in the app's language on the client: for the database calls the browser makes
 * itself (the inbox, card digits). Unknown codes keep the database's own text.
 */
export function useErrorText() {
  const t = useTranslations('errors');
  const text = (ref: ErrorRef) => (ref.key ? t(ref.key as never, ref.params as never) : ref.text || t('generic'));
  return {
    text,
    /** An Error to throw from a query or mutation, already worded; its catalog key rides along as `code`. */
    dbError: (error: { message?: string | null; details?: string | null } | null | undefined) => {
      const ref = dbErrorRef(error);
      return Object.assign(new Error(text(ref)), { code: ref.key });
    },
  };
}

/** A toast's test id for an error thrown by dbError: "error-db.<name>", or none when it has no known code. */
export function errorTestId(error: unknown): string | undefined {
  const code = error && typeof error === 'object' && 'code' in error ? error.code : null;
  return typeof code === 'string' ? `error-${code}` : undefined;
}
