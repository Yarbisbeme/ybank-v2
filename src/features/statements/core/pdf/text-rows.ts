/**
 * The text of a PDF page as the readers see it: rows of cells, top to bottom and left to right.
 * Pure (no pdf.js here): the browser adapter extracts the items, so readers are tested with
 * fictitious fixtures that keep the bank's layout.
 */

export interface PdfTextItem {
  /** 1-based page number. */
  page: number
  /** Left edge, in PDF points. */
  x: number
  /** Baseline, in PDF points from the bottom of the page. */
  y: number
  text: string
}

export interface PdfCell {
  x: number
  text: string
}

export interface PdfRow {
  page: number
  y: number
  cells: PdfCell[]
}

/** Items whose baselines differ by at most this many points share a row. */
const ROW_TOLERANCE = 2

export function groupRows(items: readonly PdfTextItem[]): PdfRow[] {
  const rows: PdfRow[] = []
  for (const item of items) {
    const text = item.text.trim()
    if (!text) continue
    const row = rows.find((r) => r.page === item.page && Math.abs(r.y - item.y) <= ROW_TOLERANCE)
    if (row) {
      row.cells.push({ x: item.x, text })
    } else {
      rows.push({ page: item.page, y: item.y, cells: [{ x: item.x, text }] })
    }
  }
  for (const row of rows) row.cells.sort((a, b) => a.x - b.x)
  return rows.sort((a, b) => a.page - b.page || b.y - a.y)
}

export function rowText(row: PdfRow): string {
  return row.cells.map((c) => c.text).join(' ')
}

/** Fusiona celdas adyacentes cuyo hueco en x es pequeño (pdf.js da cada palabra/símbolo como celda aparte). */
export function mergeCells(row: PdfRow, maxGap: number = 20): PdfRow {
  if (row.cells.length <= 1) return row
  const merged: PdfCell[] = [{ ...row.cells[0] }]
  for (let i = 1; i < row.cells.length; i++) {
    const prev = merged[merged.length - 1]
    const curr = row.cells[i]
    if (curr.x - prev.x <= maxGap) prev.text += ' ' + curr.text
    else merged.push({ ...curr })
  }
  return { ...row, cells: merged }
}
