import { describe, expect, it } from 'vitest'
import { cacheBuster, resolveCacheOwner } from './cache-owner'

// The offline cache (IndexedDB) belongs to one user. Another user signing in on the same browser
// must start clean: restoring the previous user's profile hid the tour from new users (QA, 2026-12-08).

describe('resolveCacheOwner', () => {
  it('the signed-in user owns the cache', () => {
    expect(resolveCacheOwner('user-b', 'user-a')).toBe('user-b')
  })

  it('offline (the server could not say who it is): the last owner, so the cache still restores', () => {
    expect(resolveCacheOwner(null, 'user-a')).toBe('user-a')
  })

  it('nobody known yet', () => {
    expect(resolveCacheOwner(null, null)).toBe('anonymous')
  })
})

describe('cacheBuster', () => {
  it('changes with the release and with the owner', () => {
    expect(cacheBuster('build-1', 'user-a')).toBe('build-1:user-a')
    expect(cacheBuster('build-1', 'user-a')).not.toBe(cacheBuster('build-1', 'user-b'))
    expect(cacheBuster('build-1', 'user-a')).not.toBe(cacheBuster('build-2', 'user-a'))
  })
})
