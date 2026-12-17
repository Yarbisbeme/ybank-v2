import { createSupabaseClient } from '@/lib/supabase/createServerClient';
import { NextResponse } from 'next/server';
import { recoveryLinkFromParams } from '@/features/auth/password-recovery';

/**
 * Where a password recovery email lands (audit A9). A `token_hash` link works in any browser,
 * so the person can open the email on another phone; a `code` link (Supabase's default template)
 * only finishes in the browser that asked. Either way a valid link signs the person in and opens
 * "Nueva contraseña"; anything else shows that the link no longer works.
 */
export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const link = recoveryLinkFromParams(searchParams);

  if (link) {
    const supabase = await createSupabaseClient();
    const { error } = link.kind === 'token_hash'
      ? await supabase.auth.verifyOtp({ token_hash: link.tokenHash, type: 'recovery' })
      : await supabase.auth.exchangeCodeForSession(link.code);
    if (!error) return NextResponse.redirect(`${origin}/reset-password`);
  }

  return NextResponse.redirect(`${origin}/reset-password?error=expired`);
}
