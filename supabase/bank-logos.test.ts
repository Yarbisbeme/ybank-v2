import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// Bank logos are served by the app from public/logos/banks, never from a Supabase Storage bucket:
// downloading them from the prod project in every environment and every E2E run used up the
// free plan's egress (2026-12-07). Guards the migration, the seed and the files together.

const root = resolve(__dirname, '..')
const migration = readFileSync(resolve(root, 'supabase/migrations/20261208000000_bank_logos_in_app.sql'), 'utf8')
const seed = readFileSync(resolve(root, 'supabase/seed.sql'), 'utf8')
const logoFiles = new Set(readdirSync(resolve(root, 'public/logos/banks')))

const migratedNames = [...migration.matchAll(/\('[^']+\.png',\s*'([a-z-]+)'\)/g)].map((m) => `${m[1]}.webp`)
const seedLogos = [...seed.matchAll(/"logo_url":"([^"]*)"/g)].map((m) => m[1])

describe('bank logos live in the app', () => {
  it('every logo the migration points to exists in public/logos/banks', () => {
    expect(migratedNames).toHaveLength(15)
    for (const name of migratedNames) expect(logoFiles, name).toContain(name)
  })

  it('the seed (local and CI) never loads a logo from Supabase Storage', () => {
    expect(seed).not.toMatch(/supabase\.co\/storage/)
    expect(seedLogos.length).toBeGreaterThan(0)
    for (const url of seedLogos) {
      expect(url).toMatch(/^\/logos\/banks\/[a-z-]+\.webp$/)
      expect(logoFiles, url).toContain(url.replace('/logos/banks/', ''))
    }
  })

  it('logos stay small: none over 10 KB', () => {
    for (const file of logoFiles) {
      const size = readFileSync(resolve(root, 'public/logos/banks', file)).byteLength
      expect(size, file).toBeLessThan(10 * 1024)
    }
  })

  it('public/logos/banks only holds files in use', () => {
    expect(existsSync(resolve(root, 'public/logos/banks'))).toBe(true)
    expect([...logoFiles].sort()).toEqual([...new Set(migratedNames)].sort())
  })
})
