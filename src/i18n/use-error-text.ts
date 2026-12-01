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
    /** An Error to throw from a query or mutation, already worded. */
    dbError: (error: { message?: string | null; details?: string | null } | null | undefined) =>
      new Error(text(dbErrorRef(error))),
  };
}
