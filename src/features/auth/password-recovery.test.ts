import { describe, expect, it } from 'vitest'
import { recoveryLinkFromParams, recoveryRequestOutcome } from './password-recovery'

describe('recoveryRequestOutcome', () => {
  it('says sent when Supabase accepts, known email or not', () => {
    expect(recoveryRequestOutcome(null)).toBe('sent')
  })

  it('says rate limited for both rate limit codes and for a bare 429', () => {
    expect(recoveryRequestOutcome({ code: 'over_email_send_rate_limit' })).toBe('rate_limited')
    expect(recoveryRequestOutcome({ code: 'over_request_rate_limit' })).toBe('rate_limited')
    expect(recoveryRequestOutcome({ code: null, status: 429 })).toBe('rate_limited')
  })

  it('says failed for anything else, without exposing whether the account exists', () => {
    expect(recoveryRequestOutcome({ code: 'unexpected_failure', status: 500 })).toBe('failed')
    expect(recoveryRequestOutcome({ code: 'user_not_found', status: 404 })).toBe('failed')
  })
})

describe('recoveryLinkFromParams', () => {
  it('reads a recovery token hash', () => {
    expect(recoveryLinkFromParams(new URLSearchParams('token_hash=abc&type=recovery')))
      .toEqual({ kind: 'token_hash', tokenHash: 'abc' })
  })

  it('refuses a token hash of another type: this route only finishes recoveries', () => {
    expect(recoveryLinkFromParams(new URLSearchParams('token_hash=abc&type=signup'))).toBeNull()
    expect(recoveryLinkFromParams(new URLSearchParams('token_hash=abc'))).toBeNull()
  })

  it('reads a PKCE code from the default template', () => {
    expect(recoveryLinkFromParams(new URLSearchParams('code=xyz'))).toEqual({ kind: 'code', code: 'xyz' })
  })

  it('returns null with nothing usable', () => {
    expect(recoveryLinkFromParams(new URLSearchParams(''))).toBeNull()
    expect(recoveryLinkFromParams(new URLSearchParams('token_hash=&code='))).toBeNull()
  })
})
