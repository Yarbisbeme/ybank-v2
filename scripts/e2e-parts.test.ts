import { readdirSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { E2E_PARTS, SETUP_SPEC } from '../e2e/parts'

// CI runs only the parts: a spec that no part matches would silently never run there.
const dir = path.resolve(__dirname, '../e2e/audit')
const specs = readdirSync(dir)
  .filter((name) => name.endsWith('.spec.ts'))
  .map((name) => path.join(dir, name))

describe('e2e parts', () => {
  it('finds the specs', () => {
    expect(specs.length).toBeGreaterThan(100)
  })

  it('puts every spec but the setup in exactly one part', () => {
    const misplaced = specs
      .filter((file) => !SETUP_SPEC.test(file))
      .map((file) => ({ file: path.basename(file), parts: Object.keys(E2E_PARTS).filter((part) => E2E_PARTS[part].test(file)) }))
      .filter(({ parts }) => parts.length !== 1)
    expect(misplaced).toEqual([])
  })

  it('keeps the setup out of every part', () => {
    const setup = specs.filter((file) => SETUP_SPEC.test(file))
    expect(setup.map((file) => path.basename(file))).toEqual(['01-auth-onboarding.spec.ts'])
    for (const file of setup) expect(Object.values(E2E_PARTS).some((re) => re.test(file))).toBe(false)
  })

  it('keeps specs that build on each other together', () => {
    const partOf = (prefix: string) => {
      const file = specs.find((f) => path.basename(f).startsWith(prefix))!
      return Object.keys(E2E_PARTS).find((part) => E2E_PARTS[part].test(file))
    }
    // 03 edits what 02 created; 25 reads the finish 06 left on "Nómina".
    expect(partOf('03-')).toBe(partOf('02-'))
    expect(partOf('25-')).toBe(partOf('06-'))
  })
})
