import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// statements/core must stay pure (reusable across web, mobile, and Edge Functions):
// no framework, runtime or database imports. Tests may use Node.
const ROOT = join(process.cwd(), 'src/features/statements/core')
const FORBIDDEN =
  /from\s+['"](next|next\/.*|react|react-dom|@supabase\/.*|xlsx|node:.*|fs|path|@\/(?!features\/statements\/core).*)['"]/

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) return sourceFiles(full)
    return /\.ts$/.test(name) && !/\.test\.ts$/.test(name) ? [full] : []
  })
}

describe('statements-core purity', () => {
  it('imports nothing from Next, React, Supabase, xlsx, Node or the rest of the app', () => {
    const offenders = sourceFiles(ROOT).filter((f) => FORBIDDEN.test(readFileSync(f, 'utf8')))
    expect(offenders).toEqual([])
  })

  it('writes relative imports with their .ts extension', () => {
    const offenders = sourceFiles(ROOT).flatMap((f) =>
      [...readFileSync(f, 'utf8').matchAll(/from\s+['"](\.{1,2}\/[^'"]+)['"]/g)]
        .map((m) => m[1])
        .filter((spec) => !spec.endsWith('.ts'))
        .map((spec) => `${f}: ${spec}`),
    )
    expect(offenders).toEqual([])
  })
})
