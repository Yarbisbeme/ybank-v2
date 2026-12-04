export function normalizeTagText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

/** Filters unselected tags using accent-insensitive substring matching. */
export function filterAvailableTags<T extends { id: string; name: string }>(
  availableTags: T[],
  selectedTagIds: string[],
  query: string,
): T[] {
  const normalizedQuery = normalizeTagText(query);
  return availableTags.filter(
    (tag) =>
      !selectedTagIds.includes(tag.id) &&
      normalizeTagText(tag.name).includes(normalizedQuery),
  );
}

/** Finds an existing tag matching the query case- and accent-insensitively to prevent duplicates. */
export function findExactTagMatch<T extends { id: string; name: string }>(
  availableTags: T[],
  query: string,
): T | undefined {
  const normalizedQuery = normalizeTagText(query);
  if (!normalizedQuery) {
    return undefined;
  }
  return availableTags.find(
    (tag) => normalizeTagText(tag.name) === normalizedQuery,
  );
}
