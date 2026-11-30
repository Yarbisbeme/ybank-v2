import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// ingestion-core must run unchanged in a Supabase Edge Function (Deno), a Node script and the
// browser (doc 06 §2, §8): no framework, runtime or database imports. Tests may use Node.
const ROOT = join(process.cwd(), 'src/features/ingestion/core')
const FORBIDDEN = /from\s+['"](next|next\/.*|react|react-dom|@supabase\/.*|node:.*|fs|path|@\/(?!features\/ingestion\/core).*)['"]/

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) return sourceFiles(full)
    return /\.ts$/.test(name) && !/\.test\.ts$/.test(name) ? [full] : []
  })
}

describe('ingestion-core purity', () => {
  it('imports nothing from Next, React, Supabase, Node or the rest of the app', () => {
    const offenders = sourceFiles(ROOT).filter((f) => FORBIDDEN.test(readFileSync(f, 'utf8')))
    expect(offenders).toEqual([])
  })

  it('writes relative imports with their .ts extension (Deno resolves nothing else)', () => {
    const offenders = sourceFiles(ROOT).flatMap((f) =>
      [...readFileSync(f, 'utf8').matchAll(/from\s+['"](\.{1,2}\/[^'"]+)['"]/g)]
        .map((m) => m[1])
        .filter((spec) => !spec.endsWith('.ts'))
        .map((spec) => `${f}: ${spec}`),
    )
    expect(offenders).toEqual([])
  })
})
