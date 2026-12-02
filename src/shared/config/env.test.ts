import { describe, expect, it } from 'vitest'
import { parseEnv, publicEnvSchema, serverEnvSchema } from './env'

const validPublic = {
  NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test',
  NEXT_PUBLIC_SITE_URL: 'https://ybankapp.com',
}

describe('parseEnv', () => {
  it('accepts a valid public env', () => {
    expect(parseEnv(publicEnvSchema, validPublic)).toEqual({ ...validPublic, NEXT_PUBLIC_BUILD_ID: 'dev' })
  })

  it('carries the build id that marks the offline cache, "dev" when unset', () => {
    expect(parseEnv(publicEnvSchema, { ...validPublic, NEXT_PUBLIC_BUILD_ID: 'abc123' }).NEXT_PUBLIC_BUILD_ID).toBe('abc123')
    expect(parseEnv(publicEnvSchema, { ...validPublic, NEXT_PUBLIC_BUILD_ID: '' }).NEXT_PUBLIC_BUILD_ID).toBe('dev')
  })

  it('defaults NEXT_PUBLIC_SITE_URL to localhost when unset or empty', () => {
    const env = parseEnv(publicEnvSchema, { ...validPublic, NEXT_PUBLIC_SITE_URL: '' })
    expect(env.NEXT_PUBLIC_SITE_URL).toBe('http://localhost:3000')
  })

  it('reports every invalid key in one error', () => {
    expect(() =>
      parseEnv(publicEnvSchema, { NEXT_PUBLIC_SUPABASE_URL: 'not-a-url', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: '' }),
    ).toThrowError(/NEXT_PUBLIC_SUPABASE_URL[\s\S]*NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY/)
  })

  it('says "missing" for unset variables instead of a generic validation message', () => {
    expect(() => parseEnv(publicEnvSchema, {})).toThrowError(
      /NEXT_PUBLIC_SUPABASE_URL: missing \(not set in this environment\)/,
    )
  })

  it('keeps the validation message for set-but-invalid variables', () => {
    expect(() =>
      parseEnv(publicEnvSchema, { ...validPublic, NEXT_PUBLIC_SUPABASE_URL: 'not-a-url' }),
    ).toThrowError(/NEXT_PUBLIC_SUPABASE_URL: (?!missing)/)
  })

  it('rejects secrets shorter than 32 chars', () => {
    expect(() => parseEnv(serverEnvSchema, { CRON_SECRET: 'short' })).toThrowError(/CRON_SECRET/)
  })

  it('allows optional server vars to be missing', () => {
    expect(parseEnv(serverEnvSchema, {})).toEqual({})
  })
})
