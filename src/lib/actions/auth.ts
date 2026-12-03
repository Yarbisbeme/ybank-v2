'use server'

import { redirect } from 'next/navigation';
import { createSupabaseClient } from '../supabase/createServerClient';
import { signUpSchema, loginSchema, completeOnboardingSchema } from '@/lib/validation';
import { failure } from '@/i18n/action-errors';
import { authErrorRef, dbErrorRef, errorRef, zodErrorRef } from '@/shared/i18n/errors';
import { publicEnv } from '@/shared/config/env';
import { PROFILE_COLUMNS } from '@/lib/profile-columns';
import { headers } from 'next/headers';
import { resolveOrigin } from '@/shared/config/origin';
import { getLocale } from 'next-intl/server';
import { destinationAfterSignIn } from '@/features/auth/google-sign-in';

/** Auth redirects must return to the site the user is on (prod, preview or local). */
async function authCallbackUrl(): Promise<string> {
  return `${resolveOrigin(await headers(), publicEnv.NEXT_PUBLIC_SITE_URL)}/auth/callback`;
}

export async function signUpWithEmail(input: { email: string; password: string; fullName: string }) {
  const parsed = signUpSchema.safeParse(input)
  if (!parsed.success) return failure(zodErrorRef(parsed.error))

  const { email, password, fullName } = parsed.data
  const supabase = await createSupabaseClient();

  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      data: {
        full_name: fullName,
      },
      emailRedirectTo: await authCallbackUrl(),
    },
  });

  if (error) return failure(authErrorRef(error));

  const needsEmailConfirmation = !data.session;
  return {
    success: true as const,
    user: JSON.parse(JSON.stringify(data.user)),
    needsEmailConfirmation
  }
}

export async function loginWithEmail(input: { email: string; password: string }) {
  const parsed = loginSchema.safeParse(input)
  if (!parsed.success) return failure(zodErrorRef(parsed.error))

  const { email, password } = parsed.data
  const supabase = await createSupabaseClient();

  const { error } = await supabase.auth.signInWithPassword({
    email,
    password,
  });

  if (error) return failure(authErrorRef(error));
  return { success: true as const };
}

// Login only (openid/email/profile). No Gmail scopes: they are "restricted" and would
// show every user Google's unverified-app warning at sign-in.
export async function signInWithGoogle() {
  const supabase = await createSupabaseClient();

  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: await authCallbackUrl(),
    },
  });

  if (error) return redirect('/sign-in?error=oauth_start_error');
  if (data.url) return redirect(data.url);
}

/** Where to go after signing in with Google's button (the session is already in the cookies). */
export async function googleSignInDestination(): Promise<string> {
  const supabase = await createSupabaseClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return '/sign-in';
  const { data: profile } = await supabase.from('profiles').select('onboarding_completed').eq('id', user.id).single();
  return destinationAfterSignIn(profile?.onboarding_completed);
}

// Onboarding without half-saved states (audit A4: a failed attempt left its account behind and
// a retry created another one). The password goes first, through Supabase Auth, before
// anything is written; then complete_onboarding() creates the main account and completes the
// profile in one transaction. A retry after success returns the existing account.
export async function completeOnboarding(input: unknown) {
  const parsed = completeOnboardingSchema.safeParse(input)
  if (!parsed.success) return failure(zodErrorRef(parsed.error))

  const formData = parsed.data
  const supabase = await createSupabaseClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) return failure(errorRef('auth.session_missing'));

  const isGoogleUser = user.app_metadata?.provider === 'google';

  if (formData.password) {
    const { error: pwdError } = await supabase.auth.updateUser({ password: formData.password });
    // A retry sends the password that is already set: that is not an error.
    if (pwdError && pwdError.code !== 'same_password') {
      const known = authErrorRef(pwdError);
      return failure(known.key ? known : errorRef('auth.password_failed', { message: pwdError.message }));
    }
  } else if (isGoogleUser) {
    return failure(errorRef('auth.google_needs_password'));
  }

  const { data: accountId, error } = await supabase.rpc('complete_onboarding', {
    p: {
      full_name: formData.fullName,
      currency: formData.currency,
      account_name: formData.accountName,
      institution_id: formData.institutionId,
      initial_balance: formData.initialBalance,
      // The language the person was using while signing up (cookie or browser); the DB keeps
      // 'es' or 'en' and ignores anything else.
      language: await getLocale(),
    },
  });
  if (error) return failure(dbErrorRef(error));

  const { data: profileData, error: profileError } = await supabase
    .from('profiles')
    .select(PROFILE_COLUMNS)
    .eq('id', user.id)
    .single();
  if (profileError) return failure(dbErrorRef(profileError));

  return { success: true as const, data: { ...profileData, primary_account_id: accountId } };
}

export async function signOut() {
  const supabase = await createSupabaseClient();

  // Cerramos sesión en Supabase
  await supabase.auth.signOut();
  
  // Redirigimos al usuario a la pantalla de login
  redirect('/sign-in'); 
}