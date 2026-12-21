import { describe, expect, it } from 'vitest'
import { isFirstLoad } from './first-load'

const query = (status: string, fetchStatus: string) => ({ state: { status, fetchStatus } })

describe('isFirstLoad', () => {
  it('counts a query asking for its first answer', () => {
    expect(isFirstLoad(query('pending', 'fetching'))).toBe(true)
  })

  it('does not count a refresh of data already on screen', () => {
    expect(isFirstLoad(query('success', 'fetching'))).toBe(false)
    expect(isFirstLoad(query('error', 'fetching'))).toBe(false)
  })

  it('does not count a query that waits for something else or is paused offline', () => {
    expect(isFirstLoad(query('pending', 'idle'))).toBe(false)
    expect(isFirstLoad(query('pending', 'paused'))).toBe(false)
  })
})
