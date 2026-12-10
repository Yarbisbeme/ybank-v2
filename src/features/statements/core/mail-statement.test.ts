import { describe, expect, it } from 'vitest'
import { attachmentFileName, canReadStatementFrom, mailStatementFailure } from './mail-statement'

describe('canReadStatementFrom', () => {
  it('reads the banks that have a PDF reader', () => {
    for (const bank of ['bhd', 'apap', 'lafise', 'qik', 'scotiabank']) expect(canReadStatementFrom(bank)).toBe(true)
  })

  it('does not read Popular yet, nor an unknown bank', () => {
    expect(canReadStatementFrom('popular')).toBe(false)
    expect(canReadStatementFrom(null)).toBe(false)
    expect(canReadStatementFrom(undefined)).toBe(false)
    expect(canReadStatementFrom('')).toBe(false)
  })
})

describe('mailStatementFailure', () => {
  it('maps each statement-attachment error to what the screen says', () => {
    expect(mailStatementFailure(422, 'statement_pdf_missing')).toBe('noPdf')
    expect(mailStatementFailure(410, 'inbound_email_raw_gone')).toBe('gone')
    expect(mailStatementFailure(409, 'not_a_pending_statement')).toBe('resolved')
    expect(mailStatementFailure(404, 'inbound_email_not_found')).toBe('resolved')
    expect(mailStatementFailure(401, 'not_authenticated')).toBe('signedOut')
  })

  it('a code alone is enough, and anything else may be tried again', () => {
    expect(mailStatementFailure(null, 'statement_pdf_missing')).toBe('noPdf')
    expect(mailStatementFailure(null, null)).toBe('offline')
    expect(mailStatementFailure(500, 'boom')).toBe('offline')
  })
})

describe('attachmentFileName', () => {
  it('takes the name the bank gave the PDF', () => {
    expect(attachmentFileName('attachment; filename="Estado-Noviembre.pdf"', 'estado.pdf')).toBe('Estado-Noviembre.pdf')
  })

  it('falls back when there is none', () => {
    expect(attachmentFileName(null, 'estado.pdf')).toBe('estado.pdf')
    expect(attachmentFileName('attachment', 'estado.pdf')).toBe('estado.pdf')
  })
})
