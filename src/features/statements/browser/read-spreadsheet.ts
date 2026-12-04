import type { StatementSourceFormat } from '@/features/statements/core/types'

export interface ParsedWorkbookSheet {
  name: string
  rows: unknown[][]
}

export interface ParsedWorkbook {
  fileName: string
  sourceFormat: Exclude<StatementSourceFormat, 'pdf'>
  sheets: ParsedWorkbookSheet[]
}

export type SpreadsheetReadErrorCode =
  | 'pdf_not_supported_yet'
  | 'unsupported_format'
  | 'unreadable_file'
  | 'empty_file'

export class SpreadsheetReadError extends Error {
  constructor(
    public readonly code: SpreadsheetReadErrorCode,
    message?: string,
  ) {
    super(message ?? code)
    this.name = 'SpreadsheetReadError'
  }
}

export function detectFileFormat(fileName: string): StatementSourceFormat | null {
  const lower = fileName.trim().toLowerCase()
  if (lower.endsWith('.xlsx')) return 'xlsx'
  if (lower.endsWith('.xls')) return 'xls'
  if (lower.endsWith('.csv')) return 'csv'
  if (lower.endsWith('.pdf')) return 'pdf'
  return null
}

/** Reads .xlsx, .xls, or .csv completely in memory inside the browser using SheetJS CE. */
export async function readSpreadsheetBuffer(
  fileName: string,
  buffer: ArrayBuffer,
): Promise<ParsedWorkbook> {
  const format = detectFileFormat(fileName)
  if (format === 'pdf') {
    throw new SpreadsheetReadError('pdf_not_supported_yet')
  }
  if (!format) {
    throw new SpreadsheetReadError('unsupported_format')
  }

  let XLSX: typeof import('xlsx')
  try {
    XLSX = await import('xlsx')
  } catch {
    throw new SpreadsheetReadError('unreadable_file')
  }

  let workbook: import('xlsx').WorkBook
  try {
    const bytes = new Uint8Array(buffer)
    workbook =
      format === 'csv'
        ? XLSX.read(new TextDecoder('utf-8').decode(bytes), {
            type: 'string',
            raw: true,
            cellDates: false,
          })
        : XLSX.read(bytes, {
            type: 'array',
            raw: true,
            cellDates: false,
          })
  } catch {
    throw new SpreadsheetReadError('unreadable_file')
  }

  const sheets: ParsedWorkbookSheet[] = []
  for (const name of workbook.SheetNames) {
    const sheet = workbook.Sheets[name]
    if (!sheet) continue
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      raw: true,
      defval: '',
    })
    const hasContent = rows.some((row) =>
      Array.isArray(row) && row.some((cell) => cell !== '' && cell !== null && cell !== undefined),
    )
    if (hasContent) {
      sheets.push({ name, rows })
    }
  }

  if (sheets.length === 0) {
    throw new SpreadsheetReadError('empty_file')
  }

  return {
    fileName,
    sourceFormat: format,
    sheets,
  }
}

export async function readSpreadsheetFile(file: File): Promise<ParsedWorkbook> {
  const buffer = await file.arrayBuffer()
  return readSpreadsheetBuffer(file.name, buffer)
}
