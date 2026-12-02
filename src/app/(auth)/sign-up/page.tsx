'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertCircle, Eye, EyeOff } from 'lucide-react';
import { toast } from 'sonner';
import { signInWithGoogle, signUpWithEmail } from '@/lib/actions/auth';
import { Button, IconButton } from '@/components/atoms';
import { Field, TextInput } from '@/components/molecules';
import { AuthShell } from '@/components/templates';

export default function SignUpPage() {
  const t = useTranslations('auth');
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formData, setFormData] = useState({
    fullName: '',
    email: '',
    password: '',
  });
  const tf = useTranslations('feedback.signUp');

  const handleSignUp = async (event: React.FormEvent) => {
    event.preventDefault();
    setLoading(true);
    setFormError(null);

    try {
      const result = await signUpWithEmail(formData);

      if (result.success) {
        if (result.needsEmailConfirmation) {
          toast.success(tf('createdConfirm'));
        } else {
          toast.success(tf('created'));
          router.push('/onboarding');
        }
      } else {
        const message = result.error || tf('failed');
        setFormError(message);
      }
    } catch {
      const fallback = tf('unexpected');
      setFormError(fallback);
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthShell
      title={t('signUp.title')}
      subtitle={t('signUp.subtitle')}
      footer={
        <p>
          {t('signUp.haveAccount')}{' '}
          <Link href="/sign-in" className="body-strong text-ink underline underline-offset-4 hover:text-action">
            {t('signUp.signIn')}
          </Link>
        </p>
      }
    >
      <form onSubmit={handleSignUp} className="flex flex-col gap-4">
        <Field label={t('signUp.fullName')} htmlFor="signup-name" required>
          <TextInput
            id="signup-name"
            type="text"
            autoComplete="name"
            placeholder={t('signUp.fullNamePlaceholder')}
            required
            value={formData.fullName}
            onChange={(e) => {
              if (formError) setFormError(null);
              setFormData((prev) => ({ ...prev, fullName: e.target.value }));
            }}
          />
        </Field>

        <Field label={t('email')} htmlFor="signup-email" required>
          <TextInput
            id="signup-email"
            type="email"
            autoComplete="email"
            placeholder={t('signUp.emailPlaceholder')}
            required
            value={formData.email}
            onChange={(e) => {
              if (formError) setFormError(null);
              setFormData((prev) => ({ ...prev, email: e.target.value }));
            }}
          />
        </Field>

        <Field
          label={t('password')}
          htmlFor="signup-password"
          required
        >
          <div className="relative flex items-center">
            <TextInput
              id="signup-password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="new-password"
              placeholder={t('signUp.passwordPlaceholder')}
              required
              value={formData.password}
              onChange={(e) => {
                if (formError) setFormError(null);
                setFormData((prev) => ({ ...prev, password: e.target.value }));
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
          loadingLabel={t('signUp.loading')}
        >
          {t('signUp.submit')}
        </Button>
      </form>

      <div className="flex items-center gap-3">
        <div className="h-px flex-1 bg-line" />
        <span className="small text-ink-2">{t('signUp.or')}</span>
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
          {t('signUp.google')}
        </Button>
      </form>
    </AuthShell>
  );
}
