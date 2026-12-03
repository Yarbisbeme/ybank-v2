/**
 * Sign-in with Google through an ID token (Google's own button), instead of a redirect through
 * Supabase's domain. Google's account chooser then names the site the person is on, not
 * <project>.supabase.co, and the same token flow serves the mobile apps' native Google sign-in.
 *
 * Pure functions, no imports from Next, React or Supabase.
 */

/** A one-time random value, URL-safe. The raw value goes to Supabase, its hash to Google. */
export function randomNonce(bytes = 32): string {
  const data = crypto.getRandomValues(new Uint8Array(bytes))
  let text = ''
  for (const b of data) text += String.fromCharCode(b)
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/**
 * SHA-256 of the nonce, in hex. Google puts this value in the token; Supabase hashes the raw nonce
 * it receives and compares, so a captured token cannot be replayed with another nonce.
 */
export async function hashNonce(nonce: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(nonce))
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

/** Where a person goes right after signing in: onboarding until it is completed. */
export function destinationAfterSignIn(onboardingCompleted: boolean | null | undefined, next = '/dashboard'): string {
  return onboardingCompleted ? next : '/onboarding'
}

/** Google's button takes a width in pixels, between 200 and 400. */
export function googleButtonWidth(containerWidth: number): number {
  return Math.round(Math.min(400, Math.max(200, containerWidth || 400)))
}
