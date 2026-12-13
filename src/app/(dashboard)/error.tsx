'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/atoms';

/**
 * A screen of the signed-in app that failed to render. Without this file Next.js showed its
 * generic "This page couldn't load", which says nothing about what failed: on a phone there is
 * no console, so a bug could not be diagnosed (Cuentas on staging, 2026-12-02). The detail
 * line carries the error's message (client errors) or digest (server errors, whose message
 * Next.js hides) so the person can send it.
 */
export default function DashboardError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const t = useTranslations('errors.page');

  useEffect(() => {
    console.error('[YBank] screen error', error);
  }, [error]);

  const detail = [error.digest, error.message].filter(Boolean).join(' · ');

  return (
    <section role="alert" className="flex flex-col items-start gap-3 py-10 max-w-md">
      <h1 className="title text-ink">{t('title')}</h1>
      <p className="body text-ink-2">{t('body')}</p>
      <div className="flex items-center gap-4">
        <Button variant="primary" onClick={reset}>
          {t('retry')}
        </Button>
        <Link href="/dashboard" className="small text-ink-2 underline underline-offset-2 hover:text-ink">
          {t('home')}
        </Link>
      </div>
      {detail ? (
        <p className="small text-ink-2 break-all select-all">
          {t('detail')}: <code className="font-mono" data-testid="error-detail">{detail}</code>
        </p>
      ) : null}
    </section>
  );
}
