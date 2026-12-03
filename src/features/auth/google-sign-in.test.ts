import { describe, expect, it } from 'vitest'
import { destinationAfterSignIn, googleButtonWidth, hashNonce, randomNonce } from './google-sign-in'

describe('Google sign-in with an ID token', () => {
  it('a nonce is URL-safe and different every time (G5)', () => {
    const a = randomNonce()
    const b = randomNonce()
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(a).not.toBe(b)
  })

  it('Google receives the SHA-256 of the nonce, in hex (what Supabase compares)', async () => {
    expect(await hashNonce('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  })

  it('a new person goes to onboarding; someone who finished it, to the app (G2)', () => {
    expect(destinationAfterSignIn(false)).toBe('/onboarding')
    expect(destinationAfterSignIn(null)).toBe('/onboarding')
    expect(destinationAfterSignIn(true)).toBe('/dashboard')
    expect(destinationAfterSignIn(true, '/transactions')).toBe('/transactions')
  })

  it("Google's button width stays within what Google accepts", () => {
    expect(googleButtonWidth(368)).toBe(368)
    expect(googleButtonWidth(600)).toBe(400)
    expect(googleButtonWidth(120)).toBe(200)
    expect(googleButtonWidth(0)).toBe(400)
  })
})
