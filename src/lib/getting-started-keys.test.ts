import { describe, expect, it } from 'vitest'
import { accountKeys } from './account-keys'
import { gettingStartedKeys } from './getting-started-keys'

describe('gettingStartedKeys', () => {
  // Regression (owner QA 2026-12-09): the progress had its own key and no write refreshed it, so a
  // step done in the app stayed unticked until the next visit.
  it('lives under the accounts prefix, so every write that refreshes accounts refreshes the list', () => {
    const key = gettingStartedKeys.progress('user-1')
    expect(key.slice(0, accountKeys.all.length)).toEqual([...accountKeys.all])
  })

  it('is per user', () => {
    expect(gettingStartedKeys.progress('a')).not.toEqual(gettingStartedKeys.progress('b'))
  })
})
