import { getTranslations } from 'next-intl/server';
import type { ErrorRef } from '@/shared/i18n/errors';

/**
 * What a Server Action returns when it fails: `error` already in the request's language (the web
 * shows it as is), plus the key and params so a client in another language (the mobile apps)
 * can word it itself (i18n phase 4).
 */
export interface ActionFailure {
  success: false;
  error: string;
  errorKey: string | null;
  errorParams: Record<string, string>;
}

export async function failure(ref: ErrorRef): Promise<ActionFailure> {
  const t = await getTranslations('errors');
  // Keys come from errorRef/dbErrorRef/zodErrorRef/authErrorRef, which only return known ones.
  const error = ref.key ? t(ref.key as never, ref.params as never) : ref.text || t('generic');
  return { success: false, error, errorKey: ref.key, errorParams: ref.params };
}
