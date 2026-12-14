import type { Metadata } from 'next'
import { getTranslations } from 'next-intl/server'
import type { Messages } from './catalogs'

type PageTitleKey = keyof Messages['pageTitles']

/**
 * generateMetadata for a screen: its own title in the user's language, so a
 * browser tab, history entry or screen reader announcement says which screen it
 * is. The root layout's template adds " · YBank".
 */
export function pageTitle(key: PageTitleKey) {
  return async function generateMetadata(): Promise<Metadata> {
    const t = await getTranslations('pageTitles')
    return { title: t(key) }
  }
}
