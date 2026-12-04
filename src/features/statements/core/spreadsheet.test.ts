import { describe, expect, it } from 'vitest'
import {
  buildNormalizedStatementFromGrid,
  detectHeaderRow,
  getHeaderColumns,
  headerSignature,
  normalizeHeaderText,
  parseDecimalString,
  parseSpreadsheetDate,
  suggestColumnMap,
} from './spreadsheet.ts'

describe('spreadsheet pure parser', () => {
  it('normalizes headers without accents and builds deterministic signatures', () => {
    expect(normalizeHeaderText('  Descripción / Comercio: ')).toBe('descripcion comercio')
    const sig1 = headerSignature(['Día', 'Concepto', 'Valor'])
    const sig2 = headerSignature(['dia', 'CONCEPTO', 'valor'])
    expect(sig1).toBe(sig2)
  })

  it('skips top bank metadata rows and detects split debit/credit headers', () => {
    const rows = [
      ['BANCO BHD'],
      ['Cuenta de Ahorros 4821'],
      [],
      ['Fecha Posteo', 'Descripción', 'Débito', 'Crédito', 'Referencia'],
      ['01/12/2026', 'NÓMINA QUINCENAL', '', '25,000.00', 'REF-001'],
      ['02/12/2026', 'SUPERMERCADO NACIONAL', '2,450.50', '', 'REF-002'],
    ]

    expect(detectHeaderRow(rows)).toBe(3)
    expect(getHeaderColumns(rows, 3)).toEqual([
      'Fecha Posteo',
      'Descripción',
      'Débito',
      'Crédito',
      'Referencia',
    ])

    const suggested = suggestColumnMap(rows)
    expect(suggested).toEqual({
      headerRow: 3,
      dateColumn: 'Fecha Posteo',
      descriptionColumn: 'Descripción',
      amountColumn: null,
      debitColumn: 'Débito',
      creditColumn: 'Crédito',
      referenceColumn: 'Referencia',
      dateFormat: 'DD/MM/YYYY',
    })
  })

  it('detects personal sheets in Spanish with Día, Concepto, Valor', () => {
    const rows = [
      ['Día', 'Concepto', 'Valor'],
      ['2026-12-01', 'Almuerzo', '-450.75'],
      ['2026-12-02', 'Reembolso', '1200'],
    ]

    const suggested = suggestColumnMap(rows)
    expect(suggested.headerRow).toBe(0)
    expect(suggested.dateColumn).toBe('Día')
    expect(suggested.descriptionColumn).toBe('Concepto')
    expect(suggested.amountColumn).toBe('Valor')
    expect(suggested.debitColumn).toBeNull()
    expect(suggested.creditColumn).toBeNull()
    expect(suggested.dateFormat).toBe('YYYY-MM-DD')
  })

  it('parses decimal strings without float arithmetic rounding bugs', () => {
    expect(parseDecimalString('DOP -1,250.5')).toEqual({ sign: -1, positiveDecimal: '1250.50' })
    expect(parseDecimalString('(3,400.25)')).toEqual({ sign: -1, positiveDecimal: '3400.25' })
    expect(parseDecimalString('1.250,75')).toEqual({ sign: 1, positiveDecimal: '1250.75' })
    expect(parseDecimalString('450,5')).toEqual({ sign: 1, positiveDecimal: '450.50' })
    expect(parseDecimalString(19.99)).toEqual({ sign: 1, positiveDecimal: '19.99' })
    expect(parseDecimalString('0.00')).toEqual({ sign: 1, positiveDecimal: '0.00' })
    expect(parseDecimalString('N/A')).toBeNull()
  })

  it('parses ISO, DD/MM/YYYY, MM/DD/YYYY and Excel serial dates while rejecting invalid calendar dates', () => {
    expect(parseSpreadsheetDate('2026-12-04T10:15:00Z', 'DD/MM/YYYY')).toBe('2026-12-04')
    expect(parseSpreadsheetDate('15/02/2026', 'DD/MM/YYYY')).toBe('2026-02-15')
    expect(parseSpreadsheetDate('02/15/2026', 'MM/DD/YYYY')).toBe('2026-02-15')
    // Excel serial 46000 = 2025-12-09
    expect(parseSpreadsheetDate(46000, 'DD/MM/YYYY')).toBe('2025-12-09')
    expect(parseSpreadsheetDate('30/02/2026', 'DD/MM/YYYY')).toBeNull()
    expect(parseSpreadsheetDate('N/A', 'DD/MM/YYYY')).toBeNull()
  })

  it('builds NormalizedStatement preserving string amounts, skipping blank/invalid rows, and leaving closingBalance null', () => {
    const rows = [
      ['Día', 'Concepto', 'Valor'],
      ['01/12/2026', 'NÓMINA', '25,000.00'],
      ['', '', ''],
      ['02/12/2026', 'FARMACIA CAROL', '-890.00'],
      ['N/A', 'TOTAL DEL PERIODO', '24,110.00'],
    ]

    const map = suggestColumnMap(rows)
    const built = buildNormalizedStatementFromGrid({
      rows,
      map,
      sourceFormat: 'csv',
      currency: 'DOP',
      accountId: 'acc-1',
    })

    expect(built.skippedRows).toEqual([
      {
        rowNumber: 5,
        reason: 'invalid_date',
        rawDate: 'N/A',
        rawDescription: 'TOTAL DEL PERIODO',
      },
    ])
    expect(built.validCount).toBe(2)
    expect(built.statement).not.toBeNull()
    expect(built.statement!.closingBalance).toBeNull()
    expect(built.statement!.periodStart).toBe('2026-12-01')
    expect(built.statement!.periodEnd).toBe('2026-12-02')
    expect(built.statement!.lines).toEqual([
      {
        index: 0,
        date: '2026-12-01',
        amount: '25000.00',
        direction: 'credit',
        description: 'NÓMINA',
        reference: null,
      },
      {
        index: 1,
        date: '2026-12-02',
        amount: '890.00',
        direction: 'debit',
        description: 'FARMACIA CAROL',
        reference: null,
      },
    ])
  })

  it('returns null statement when no valid movement rows exist', () => {
    const rows = [
      ['Fecha', 'Descripción', 'Monto'],
      ['N/A', 'Sin datos', 'abc'],
    ]
    const map = suggestColumnMap(rows)
    const built = buildNormalizedStatementFromGrid({
      rows,
      map,
      sourceFormat: 'xlsx',
      currency: 'USD',
    })
    expect(built.statement).toBeNull()
    expect(built.validCount).toBe(0)
    expect(built.skippedRows).toHaveLength(1)
  })
})
