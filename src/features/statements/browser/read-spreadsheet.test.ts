import { describe, expect, it } from 'vitest'
import * as XLSX from 'xlsx'
import { readSpreadsheetBuffer, SpreadsheetReadError } from './read-spreadsheet'

describe('readSpreadsheetBuffer (SheetJS browser adapter)', () => {
  it('rejects .pdf cleanly with pdf_not_supported_yet', async () => {
    const buf = new TextEncoder().encode('%PDF-1.4').buffer
    await expect(readSpreadsheetBuffer('estado.pdf', buf)).rejects.toMatchObject({
      name: 'SpreadsheetReadError',
      code: 'pdf_not_supported_yet',
    })
  })

  it('rejects unknown file extensions', async () => {
    const buf = new ArrayBuffer(4)
    await expect(readSpreadsheetBuffer('archivo.txt', buf)).rejects.toBeInstanceOf(
      SpreadsheetReadError,
    )
  })

  it('reads UTF-8 CSV files cleanly', async () => {
    const csv = 'Día,Concepto,Valor\n01/12/2026,Café Santo Domingo,-350.00\n'
    const buf = new TextEncoder().encode(csv).buffer
    const parsed = await readSpreadsheetBuffer('gastos.csv', buf)
    expect(parsed.sourceFormat).toBe('csv')
    expect(parsed.sheets).toHaveLength(1)
    expect(parsed.sheets[0].rows[0]).toEqual(['Día', 'Concepto', 'Valor'])
    expect(parsed.sheets[0].rows[1][1]).toBe('Café Santo Domingo')
  })

  it('reads multi-sheet XLSX workbooks cleanly', async () => {
    const wb = XLSX.utils.book_new()
    const ws = XLSX.utils.aoa_to_sheet([
      ['Fecha', 'Descripción', 'Débito', 'Crédito'],
      ['02/12/2026', 'Supermercado', '1250.50', ''],
    ])
    XLSX.utils.book_append_sheet(wb, ws, 'Movimientos')
    const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer

    const parsed = await readSpreadsheetBuffer('banco.xlsx', out)
    expect(parsed.sourceFormat).toBe('xlsx')
    expect(parsed.sheets[0].name).toBe('Movimientos')
    expect(parsed.sheets[0].rows[1]).toEqual(['02/12/2026', 'Supermercado', '1250.50', ''])
  })
})
