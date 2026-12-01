/**
 * Category names in the app's language. System categories carry a stable key (categories.key,
 * set by the backend) worded by the catalog; a person's own categories have no key and keep the
 * name they wrote. Pure: web and mobile share it.
 */
import { CATALOGS } from './catalogs'

export type CategoryKey = keyof (typeof CATALOGS)['es']['categories']

export function isCategoryKey(key: string | null | undefined): key is CategoryKey {
  return typeof key === 'string' && Object.prototype.hasOwnProperty.call(CATALOGS.es.categories, key)
}

export function categoryName(
  category: { key?: string | null; name: string } | null | undefined,
  words: (key: CategoryKey) => string,
): string | null {
  if (!category) return null
  return isCategoryKey(category.key) ? words(category.key) : category.name
}
