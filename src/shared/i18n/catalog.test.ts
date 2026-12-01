import { describe, expect, it } from 'vitest'
import { createTranslator } from 'next-intl'
import { LOCALES } from './locales'
import { CATALOGS } from './catalogs'

// The catalogs are the contract every client reads (web now, mobile later): never a missing key
// in one language, never a message that fails to format.

type Tree = { [key: string]: string | Tree }

function keysOf(tree: Tree, prefix = ''): string[] {
  return Object.entries(tree).flatMap(([key, value]) =>
    typeof value === 'string' ? [`${prefix}${key}`] : keysOf(value, `${prefix}${key}.`),
  )
}

function messageAt(tree: Tree, path: string): string {
  return path.split('.').reduce<string | Tree>((node, key) => (node as Tree)[key], tree) as string
}

/** A value for every {placeholder} of an ICU message (numbers work for plurals too). */
function sampleValues(message: string): Record<string, number> {
  const names = [...message.matchAll(/\{\s*(\w+)\s*[,}]/g)].map((m) => m[1])
  return Object.fromEntries(names.map((name) => [name, 2]))
}

describe('i18n catalogs', () => {
  const source = keysOf(CATALOGS.es as Tree).sort()

  it('Spanish is not empty', () => {
    expect(source.length).toBeGreaterThan(0)
  })

  for (const locale of LOCALES) {
    it(`${locale} has exactly the same keys as Spanish`, () => {
      expect(keysOf(CATALOGS[locale] as Tree).sort()).toEqual(source)
    })

    it(`${locale}: every message is valid ICU and formats`, () => {
      const errors: string[] = []
      const t = createTranslator({
        locale,
        messages: CATALOGS[locale],
        onError: (error) => errors.push(error.message),
      })
      for (const key of source) {
        const message = messageAt(CATALOGS[locale] as Tree, key)
        expect(message.trim(), `${locale}.${key} is empty`).not.toBe('')
        // Rich messages (<strong>…</strong>) need a function per tag, as the screens pass them.
        const tags = [...message.matchAll(/<(\w+)>/g)].map((m) => m[1])
        if (tags.length > 0) {
          const handlers = Object.fromEntries(tags.map((tag) => [tag, (chunks: string) => chunks]))
          // eslint-disable-next-line @typescript-eslint/no-explicit-any -- keys are checked at runtime here
          t.markup(key as any, { ...sampleValues(message), ...handlers })
        } else {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any -- keys are checked at runtime here
          t(key as any, sampleValues(message))
        }
      }
      expect(errors).toEqual([])
    })
  }
})
