'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertCircle, Eye, EyeOff } from 'lucide-react';
import { toast } from 'sonner';
import { loginWithEmail } from '@/lib/actions/auth';
import { Button, IconButton } from '@/components/atoms';
import { Field, TextInput } from '@/components/molecules';
import { AuthShell } from '@/components/templates';
import { GoogleSignInButton } from '@/components/auth/GoogleSignInButton';

export default function SignInPage() {
  const t = useTranslations('auth');
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const tf = useTranslations('feedback.signIn');

  const handleEmailLogin = async (event: React.FormEvent) => {
    event.preventDefault();
    setLoading(true);
    setFormError(null);

    try {
      const result = await loginWithEmail({ email, password });
      if (result.success) {
        toast.success(tf('welcome'), { testId: 'welcome-toast' });
        router.push('/dashboard');
        router.refresh();
        return;
      }

      const message = result.error || tf('failed');
      setFormError(message);
      setLoading(false);
    } catch {
      const fallback = tf('unexpected');
      setFormError(fallback);
      setLoading(false);
    }
  };

  return (
    <AuthShell
      title={t('signIn.title')}
      subtitle={t('signIn.subtitle')}
      footer={
        <p>
          {t('signIn.noAccount')}{' '}
          <Link href="/sign-up" className="body-strong text-ink underline underline-offset-4 hover:text-action">
            {t('signIn.createAccount')}
          </Link>
        </p>
      }
    >
      <form onSubmit={handleEmailLogin} className="flex flex-col gap-4">
        <Field label={t('email')} htmlFor="signin-email" required>
          <TextInput
            id="signin-email"
            type="email"
            autoComplete="email"
            placeholder={t('signIn.emailPlaceholder')}
            required
            value={email}
            onChange={(e) => {
              if (formError) setFormError(null);
              setEmail(e.target.value);
            }}
          />
        </Field>

        <Field
          label={t('password')}
          htmlFor="signin-password"
          required
        >
          <div className="relative flex items-center">
            <TextInput
              id="signin-password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="current-password"
              placeholder={t('signIn.passwordPlaceholder')}
              required
              value={password}
              onChange={(e) => {
                if (formError) setFormError(null);
                setPassword(e.target.value);
              }}
              className="pr-11"
            />
            <IconButton
              size="sm"
              variant="ghost"
              aria-label={
                showPassword ? t('hidePassword') : t('showPassword')
              }
              onClick={() => setShowPassword((prev) => !prev)}
              className="absolute right-1.5"
            >
              {showPassword ? (
                <EyeOff size={16} strokeWidth={2} />
              ) : (
                <Eye size={16} strokeWidth={2} />
              )}
            </IconButton>
          </div>
        </Field>

        {/* Audit A9: the way out sits where the person gets stuck. min-h-11 keeps a 44 px touch
            area; the negative margin pulls it under the field instead of a full gap away. */}
        <Link
          href="/forgot-password"
          data-testid="signin-forgot"
          className="-mt-3 self-end inline-flex min-h-11 items-center rounded-control small text-ink-2 underline-offset-4 hover:text-action hover:underline focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
        >
          {t('signIn.forgot')}
        </Link>

        {formError ? (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-tile border border-debit bg-surface px-3.5 py-2.5 small text-debit"
          >
            <AlertCircle size={16} strokeWidth={2} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>{formError}</span>
          </div>
        ) : null}

        <Button
          type="submit"
          variant="primary"
          size="lg"
          fullWidth
          data-testid="signin-submit"
          loading={loading}
          loadingLabel={t('signIn.loading')}
        >
          {t('signIn.submit')}
        </Button>
      </form>

      <div className="flex items-center gap-3">
        <div className="h-px flex-1 bg-line" />
        <span className="small text-ink-2">{t('signIn.or')}</span>
        <div className="h-px flex-1 bg-line" />
      </div>

      <GoogleSignInButton mode="signIn" />
    </AuthShell>
  );
}
