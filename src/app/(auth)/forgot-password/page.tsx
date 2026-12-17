'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { AlertCircle, MailCheck } from 'lucide-react';
import { requestPasswordReset } from '@/lib/actions/auth';
import { Button } from '@/components/atoms';
import { Field, TextInput } from '@/components/molecules';
import { AuthShell } from '@/components/templates';

type Notice = { tone: 'sent' | 'error'; text: string } | null;

/**
 * Audit A9: ask for a recovery link. The same message answers every email, with or without an
 * account, so the screen never tells a stranger who uses YBank. The email stays typed on every
 * outcome, so asking again costs one tap.
 */
export default function ForgotPasswordPage() {
  const t = useTranslations('auth');
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setLoading(true);
    setNotice(null);
    try {
      const result = await requestPasswordReset({ email });
      if (!result.success) {
        setNotice({ tone: 'error', text: result.error });
      } else if (result.outcome === 'sent') {
        setNotice({ tone: 'sent', text: t('forgot.sent') });
      } else {
        setNotice({ tone: 'error', text: t(result.outcome === 'rate_limited' ? 'forgot.rateLimited' : 'forgot.failed') });
      }
    } catch {
      // The action never reached the server: no connection.
      setNotice({ tone: 'error', text: t('forgot.offline') });
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthShell
      title={t('forgot.title')}
      subtitle={t('forgot.subtitle')}
      footer={
        <Link
          href="/sign-in"
          data-testid="forgot-back"
          className="body-strong text-ink underline underline-offset-4 hover:text-action"
        >
          {t('forgot.backToSignIn')}
        </Link>
      }
    >
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <Field label={t('email')} htmlFor="forgot-email" required>
          <TextInput
            id="forgot-email"
            data-testid="forgot-email"
            type="email"
            autoComplete="email"
            placeholder={t('signIn.emailPlaceholder')}
            required
            value={email}
            onChange={(e) => {
              if (notice?.tone === 'error') setNotice(null);
              setEmail(e.target.value);
            }}
          />
        </Field>

        {notice ? (
          <div
            role={notice.tone === 'error' ? 'alert' : 'status'}
            data-testid={notice.tone === 'sent' ? 'forgot-sent' : 'forgot-error'}
            className={
              notice.tone === 'sent'
                ? 'flex items-start gap-2.5 rounded-tile border border-line bg-surface px-3.5 py-2.5 small text-ink'
                : 'flex items-start gap-2.5 rounded-tile border border-debit bg-surface px-3.5 py-2.5 small text-debit'
            }
          >
            {notice.tone === 'sent' ? (
              <MailCheck size={16} strokeWidth={2} className="mt-0.5 shrink-0 text-action" aria-hidden="true" />
            ) : (
              <AlertCircle size={16} strokeWidth={2} className="mt-0.5 shrink-0" aria-hidden="true" />
            )}
            <span>{notice.text}</span>
          </div>
        ) : null}

        <Button
          type="submit"
          variant="primary"
          size="lg"
          fullWidth
          data-testid="forgot-submit"
          loading={loading}
          loadingLabel={t('forgot.loading')}
        >
          {t('forgot.submit')}
        </Button>
      </form>
    </AuthShell>
  );
}
