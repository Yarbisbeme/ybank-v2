import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { createSupabaseClient } from '@/lib/supabase/createServerClient';
import { buttonVariants } from '@/components/atoms';
import { AuthShell } from '@/components/templates';
import { ResetPasswordForm } from './ResetPasswordForm';

/**
 * Audit A9: the screen a recovery link opens. /auth/confirm signs the person in first, so no
 * session (or ?error=expired from it) means the link was used, expired or broken: say so and offer
 * another, instead of a form that would fail when saved.
 */
export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const t = await getTranslations('auth');
  const { error } = await searchParams;
  const supabase = await createSupabaseClient();
  const { data: { user } } = await supabase.auth.getUser();

  const backToSignIn = (
    <Link href="/sign-in" className="body-strong text-ink underline underline-offset-4 hover:text-action">
      {t('forgot.backToSignIn')}
    </Link>
  );

  if (error || !user) {
    return (
      <AuthShell title={t('reset.expiredTitle')} subtitle={t('reset.expiredBody')} footer={backToSignIn}>
        <Link
          href="/forgot-password"
          data-testid="reset-request-another"
          className={buttonVariants({ variant: 'primary', size: 'lg', fullWidth: true })}
        >
          {t('reset.requestAnother')}
        </Link>
      </AuthShell>
    );
  }

  return (
    <AuthShell title={t('reset.title')} subtitle={t('reset.subtitle')} footer={backToSignIn}>
      <ResetPasswordForm />
    </AuthShell>
  );
}
