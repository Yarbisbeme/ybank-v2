import { describe, expect, it } from 'vitest'
import { defaultSourceAccountId } from './default-source'

// Movement form, origin by default (owner 2026-12-09; escenarios tareas-ui-2026-12-09, tarea 3):
// the card in focus, else the main account, else empty. Only for a new movement typed from scratch.

const accounts = [{ id: 'visa' }, { id: 'nomina' }, { id: 'efectivo' }]
const fresh = { transactionId: undefined, hasInitialData: false, reviewEmailId: undefined }

describe('defaultSourceAccountId', () => {
  it('the card in focus wins (front of the carousel, or the account open in Cuentas)', () => {
    expect(defaultSourceAccountId({ ...fresh, requested: undefined, inFocus: 'visa', primary: 'nomina', accounts })).toBe('visa')
  })

  it('no card in focus: the main account', () => {
    expect(defaultSourceAccountId({ ...fresh, requested: undefined, inFocus: null, primary: 'nomina', accounts })).toBe('nomina')
  })

  it('neither: empty, the person picks', () => {
    expect(defaultSourceAccountId({ ...fresh, requested: undefined, inFocus: null, primary: null, accounts })).toBeUndefined()
  })

  it('an account that is no longer active (archived, deleted) is skipped', () => {
    expect(defaultSourceAccountId({ ...fresh, requested: undefined, inFocus: 'gone', primary: 'nomina', accounts })).toBe('nomina')
    expect(defaultSourceAccountId({ ...fresh, requested: undefined, inFocus: null, primary: 'gone', accounts })).toBeUndefined()
  })

  it('the button that opened the form named an account: that one, as today', () => {
    expect(defaultSourceAccountId({ ...fresh, requested: 'efectivo', inFocus: 'visa', primary: 'nomina', accounts })).toBe('efectivo')
  })

  it('editing a movement, or filling one from an email or a copy: nothing is guessed', () => {
    const base = { requested: undefined, inFocus: 'visa', primary: 'nomina', accounts }
    expect(defaultSourceAccountId({ ...base, transactionId: 't1', hasInitialData: false, reviewEmailId: undefined })).toBeUndefined()
    expect(defaultSourceAccountId({ ...base, transactionId: undefined, hasInitialData: true, reviewEmailId: undefined })).toBeUndefined()
    expect(defaultSourceAccountId({ ...base, transactionId: undefined, hasInitialData: false, reviewEmailId: 'e1' })).toBeUndefined()
  })
})
