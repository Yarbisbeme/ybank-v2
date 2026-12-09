import { afterEach, describe, expect, it } from 'vitest'
import {
  clearPendingImportFile,
  peekPendingImportFile,
  stagePendingImportFile,
  takePendingImportFile,
} from './pending-import-file'

describe('pending-import-file', () => {
  afterEach(() => {
    clearPendingImportFile()
  })

  it('stages a file for an account and consumes it once', () => {
    const file = new File(['%PDF-1.4'], 'estado-bhd.pdf', { type: 'application/pdf' })
    stagePendingImportFile('acc-bhd', file)

    expect(peekPendingImportFile('acc-bhd')).toEqual({ accountId: 'acc-bhd', file })
    expect(takePendingImportFile('acc-bhd')).toBe(file)
    expect(peekPendingImportFile('acc-bhd')).toBeNull()
    expect(takePendingImportFile('acc-bhd')).toBeNull()
  })

  it('does not leak a staged file to a different accountId', () => {
    const file = new File(['csv'], 'movs.csv', { type: 'text/csv' })
    stagePendingImportFile('acc-1', file)

    expect(peekPendingImportFile('acc-2')).toBeNull()
    expect(takePendingImportFile('acc-2')).toBeNull()
    expect(peekPendingImportFile('acc-1')).toEqual({ accountId: 'acc-1', file })
  })

  it('overwrites the staged slot with the most recent selection and clears cleanly', () => {
    const first = new File(['a'], 'first.pdf', { type: 'application/pdf' })
    const second = new File(['b'], 'second.pdf', { type: 'application/pdf' })

    stagePendingImportFile('acc-1', first)
    stagePendingImportFile('acc-2', second)

    expect(peekPendingImportFile('acc-1')).toBeNull()
    expect(takePendingImportFile(null)).toBe(second)

    stagePendingImportFile('acc-3', first)
    clearPendingImportFile()
    expect(peekPendingImportFile('acc-3')).toBeNull()
  })
})
