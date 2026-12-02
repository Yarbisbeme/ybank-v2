'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertCircle, Eye, EyeOff } from 'lucide-react';
import { toast } from 'sonner';
import { loginWithEmail, signInWithGoogle } from '@/lib/actions/auth';
import { Button, IconButton } from '@/components/atoms';
import { Field, TextInput } from '@/components/molecules';
import { AuthShell } from '@/components/templates';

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
        toast.success(tf('welcome'));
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

      <form action={signInWithGoogle}>
        <Button
          type="submit"
          variant="secondary"
          size="lg"
          fullWidth
          leftIcon={
            <Image
              src="/icons/google.svg"
              width={18}
              height={18}
              alt=""
              aria-hidden="true"
            />
          }
        >
          {t('signIn.google')}
        </Button>
      </form>
    </AuthShell>
  );
}
