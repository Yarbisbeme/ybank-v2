import { describe, expect, it } from 'vitest'
import type { SpreadsheetColumnMap } from './types.ts'
import {
  formatAmountColumnLabel,
  getAmountMode,
  resolveMappingTrayMode,
  resolveSpotlightField,
  toggleMappingField,
} from './mapping-view.ts'

const BASE_MAP: SpreadsheetColumnMap = {
  headerRow: 3,
  dateColumn: 'Fecha Posteo',
  descriptionColumn: 'Descripción',
  amountColumn: null,
  debitColumn: 'Débito',
  creditColumn: 'Crédito',
  referenceColumn: null,
  dateFormat: 'DD/MM/YYYY',
}

describe('mapping-view pure helpers', () => {
  it('detects split vs single amount mode', () => {
    expect(getAmountMode(BASE_MAP)).toBe('split')
    expect(
      getAmountMode({
        ...BASE_MAP,
        debitColumn: 'Cargo',
        creditColumn: null,
      }),
    ).toBe('split')
    expect(
      getAmountMode({
        ...BASE_MAP,
        amountColumn: 'Monto',
        debitColumn: null,
        creditColumn: null,
      }),
    ).toBe('single')
  })

  it('formats the amount column label concisely for the tactile rail', () => {
    expect(formatAmountColumnLabel(BASE_MAP, 'Sin columna')).toBe('Débito / Crédito')
    expect(
      formatAmountColumnLabel(
        { ...BASE_MAP, creditColumn: null },
        'Sin columna',
      ),
    ).toBe('Débito')
    expect(
      formatAmountColumnLabel(
        { ...BASE_MAP, debitColumn: null },
        'Sin columna',
      ),
    ).toBe('Crédito')
    expect(
      formatAmountColumnLabel(
        { ...BASE_MAP, debitColumn: null, creditColumn: null, amountColumn: 'Monto' },
        'Sin columna',
      ),
    ).toBe('Monto')
    expect(
      formatAmountColumnLabel(
        { ...BASE_MAP, debitColumn: null, creditColumn: null, amountColumn: '' },
        'Sin columna',
      ),
    ).toBe('Sin columna')
  })

  it('resolves the editor tray mode honestly for detected, review-return, manual toggle, and empty', () => {
    expect(
      resolveMappingTrayMode({
        requested: 'auto',
        validCount: 28,
        openedFromReview: false,
      }),
    ).toBeNull()

    expect(
      resolveMappingTrayMode({
        requested: 'auto',
        validCount: 28,
        openedFromReview: true,
      }),
    ).toBe('amount')

    expect(
      resolveMappingTrayMode({
        requested: 'date',
        validCount: 28,
        openedFromReview: false,
      }),
    ).toBe('date')

    expect(
      resolveMappingTrayMode({
        requested: 'closed',
        validCount: 28,
        openedFromReview: true,
      }),
    ).toBeNull()

    expect(
      resolveMappingTrayMode({
        requested: 'closed',
        validCount: 0,
        openedFromReview: false,
      }),
    ).toBe('all')

    expect(
      resolveMappingTrayMode({
        requested: 'date',
        validCount: 0,
        openedFromReview: false,
      }),
    ).toBe('all')
  })

  it('prefers hover spotlight, otherwise follows the active single-field tray', () => {
    expect(resolveSpotlightField({ hoverField: 'date', trayMode: 'amount' })).toBe('date')
    expect(resolveSpotlightField({ hoverField: null, trayMode: 'amount' })).toBe('amount')
    expect(resolveSpotlightField({ hoverField: null, trayMode: 'all' })).toBeNull()
    expect(resolveSpotlightField({ hoverField: null, trayMode: null })).toBeNull()
  })

  it('toggles a column slot open and closed cleanly', () => {
    expect(toggleMappingField(null, 'amount')).toBe('amount')
    expect(toggleMappingField('date', 'amount')).toBe('amount')
    expect(toggleMappingField('amount', 'amount')).toBe('closed')
    expect(toggleMappingField('all', 'date')).toBe('date')
  })
})
