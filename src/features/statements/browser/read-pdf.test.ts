import { describe, expect, it } from 'vitest'
import { pdfErrorCode } from './read-pdf'

/** The shape pdf.js throws for a protected PDF (checked against the APAP sample, 2026-12-08). */
function passwordException(code: 1 | 2) {
  const err = new Error(code === 1 ? 'No password given' : 'Incorrect Password')
  err.name = 'PasswordException'
  return Object.assign(err, { code })
}

describe('pdfErrorCode', () => {
  it('a protected PDF opened without a password asks for it', () => {
    expect(pdfErrorCode(passwordException(1), false)).toBe('password_required')
  })

  it('a password that does not open it is wrong, whatever code pdf.js used', () => {
    expect(pdfErrorCode(passwordException(2), true)).toBe('wrong_password')
    expect(pdfErrorCode(passwordException(1), true)).toBe('wrong_password')
  })

  it('anything else is an unreadable file', () => {
    expect(pdfErrorCode(new Error('Invalid PDF structure'), false)).toBe('unreadable_file')
    expect(pdfErrorCode('boom', true)).toBe('unreadable_file')
  })
})
