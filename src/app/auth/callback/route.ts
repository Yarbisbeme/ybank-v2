import { createSupabaseClient } from '@/lib/supabase/createServerClient';
import { NextResponse } from 'next/server';
import { destinationAfterSignIn } from '@/features/auth/google-sign-in';

/** Only same-origin relative paths: blocks `//evil.com` and absolute URLs. */
function safeNextPath(raw: string | null): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) return '/dashboard';
  return raw;
}

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get('code');
  const next = safeNextPath(searchParams.get('next'));

  if (code) {
    const supabase = await createSupabaseClient();
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);

    if (!error && data.session) {
      // Google provider tokens are intentionally not stored: bank emails arrive by
      // forwarding (docs/arquitectura/01-OFFLINE-E-INGESTA.md). The one-time Gmail
      // history import will use its own consent flow and encrypted storage.
      const { data: profile } = await supabase
        .from('profiles')
        .select('onboarding_completed')
        .eq('id', data.session.user.id)
        .single();

      return NextResponse.redirect(`${origin}${destinationAfterSignIn(profile?.onboarding_completed, next)}`);
    }
  }

  return NextResponse.redirect(`${origin}/sign-in?error=auth_callback_failed`);
}
