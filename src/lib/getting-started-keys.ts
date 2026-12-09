import { accountKeys } from './account-keys'

/**
 * Query keys for "Primeros pasos" (getting_started_progress). The progress is read from the
 * person's movements, cards, bank emails and statements, and every write to those already
 * invalidates ['accounts'] (saving a movement or a card, applying a statement, confirming an email,
 * DataVersionSync when an email arrives). Living under that prefix, the list ticks a step while the
 * person is looking, instead of only on the next visit (owner QA 2026-12-09).
 */
export const gettingStartedKeys = {
  progress: (userId: string | undefined) => [...accountKeys.all, 'getting-started', userId] as const,
}
