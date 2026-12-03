import { z } from 'zod'

/**
 * Environment variables validated at startup.
 *
 * Public vars must be read with literal `process.env.NEXT_PUBLIC_*` accesses so
 * Next.js can inline them into the client bundle; do not iterate over process.env.
 */

export const publicEnvSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.url(),
  // Supabase's current client key (`sb_publishable_...`), which replaces the legacy anon JWT.
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: z.string().min(1),
  NEXT_PUBLIC_SITE_URL: z.url().default('http://localhost:3000'),
  // Set by next.config.ts at build time (the deploy's commit, or a timestamp locally). It marks
  // the offline cache so a release never restores data shaped by another release.
  NEXT_PUBLIC_BUILD_ID: z.string().min(1).default('dev'),
  // The OAuth client Supabase's Google provider uses (public by design). With it, sign-in uses
  // Google's own button; without it, the redirect through Supabase.
  NEXT_PUBLIC_GOOGLE_CLIENT_ID: z.string().regex(/.apps.googleusercontent.com$/).optional(),
})

// Vars for features not built yet are optional; make them required when the
// feature that needs them lands, so a missing secret fails at boot, not at runtime.
export const serverEnvSchema = z.object({
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1).optional(),
  GOOGLE_CLIENT_ID: z.string().min(1).optional(),
  GOOGLE_CLIENT_SECRET: z.string().min(1).optional(),
  CRON_SECRET: z.string().min(32).optional(),
  INGEST_WEBHOOK_SECRET: z.string().min(32).optional(),
  TOKEN_ENCRYPTION_KEY: z.string().min(32).optional(),
  GEMINI_API_KEY: z.string().min(1).optional(),
})

export type PublicEnv = z.infer<typeof publicEnvSchema>
export type ServerEnv = z.infer<typeof serverEnvSchema>

export function parseEnv<S extends z.ZodType>(schema: S, input: Record<string, string | undefined>): z.infer<S> {
  // Treat empty strings as unset so `KEY=` in .env files behaves like a missing key.
  const cleaned = Object.fromEntries(
    Object.entries(input).map(([k, v]) => [k, v === '' ? undefined : v]),
  )
  const result = schema.safeParse(cleaned)
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => {
        const key = issue.path.join('.')
        // The most common cause on Vercel: the variable exists in Production but not in Preview.
        const reason = cleaned[key] === undefined ? 'missing (not set in this environment)' : issue.message
        return `  - ${key}: ${reason}`
      })
      .join('\n')
    throw new Error(`Invalid environment variables:\n${details}`)
  }
  return result.data
}

export const publicEnv: PublicEnv = parseEnv(publicEnvSchema, {
  NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
  // Legacy name accepted as a fallback while environments migrate; remove once none use it.
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL,
  NEXT_PUBLIC_BUILD_ID: process.env.NEXT_PUBLIC_BUILD_ID,
  NEXT_PUBLIC_GOOGLE_CLIENT_ID: process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID,
})

let cachedServerEnv: ServerEnv | undefined

/** Server-only. Lazy so importing this module from client code never touches secrets. */
export function getServerEnv(): ServerEnv {
  if (typeof window !== 'undefined') {
    throw new Error('getServerEnv() must not be called in the browser')
  }
  cachedServerEnv ??= parseEnv(serverEnvSchema, {
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
    GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET,
    CRON_SECRET: process.env.CRON_SECRET,
    INGEST_WEBHOOK_SECRET: process.env.INGEST_WEBHOOK_SECRET,
    TOKEN_ENCRYPTION_KEY: process.env.TOKEN_ENCRYPTION_KEY,
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
  })
  return cachedServerEnv
}
