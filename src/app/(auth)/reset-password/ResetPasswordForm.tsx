'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { AlertCircle, Eye, EyeOff } from 'lucide-react';
import { toast } from 'sonner';
import { updatePassword } from '@/lib/actions/auth';
import { Button, IconButton } from '@/components/atoms';
import { Field, TextInput } from '@/components/molecules';

/** One field and one action: the person is mid-recovery and only needs the new password. */
export function ResetPasswordForm() {
  const t = useTranslations('auth');
  const router = useRouter();
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setLoading(true);
    setFormError(null);
    try {
      const result = await updatePassword({ password });
      if (result.success) {
        toast.success(t('reset.done'), { testId: 'password-reset-toast' });
        router.push('/dashboard');
        router.refresh();
        return;
      }
      // The session ended between opening the link and saving: the server page then shows
      // "Este enlace ya no sirve" with its way out.
      if (result.errorKey === 'auth.session_missing') {
        router.replace('/reset-password?error=expired');
        return;
      }
      setFormError(result.error);
    } catch {
      setFormError(t('reset.offline'));
    }
    setLoading(false);
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      <Field label={t('reset.label')} htmlFor="reset-password" required>
        <div className="relative flex items-center">
          <TextInput
            id="reset-password"
            data-testid="reset-password-input"
            type={showPassword ? 'text' : 'password'}
            autoComplete="new-password"
            placeholder={t('reset.placeholder')}
            minLength={6}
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
            data-testid="reset-password-toggle"
            aria-label={showPassword ? t('hidePassword') : t('showPassword')}
            onClick={() => setShowPassword((prev) => !prev)}
            className="absolute right-1.5"
          >
            {showPassword ? <EyeOff size={16} strokeWidth={2} /> : <Eye size={16} strokeWidth={2} />}
          </IconButton>
        </div>
      </Field>

      {formError ? (
        <div
          role="alert"
          data-testid="reset-error"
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
        data-testid="reset-submit"
        loading={loading}
        loadingLabel={t('reset.loading')}
      >
        {t('reset.submit')}
      </Button>
    </form>
  );
}
