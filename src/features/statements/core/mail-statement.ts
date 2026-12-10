import { PDF_STATEMENT_BANKS } from './pdf/read-pdf-statement.ts'

/**
 * Phase F (owner 2026-12-10, maqueta estados-fase-f): a statement that arrived by email. The inbox
 * notice opens /accounts/import with it; the PDF comes from statement-attachment (backend #250) and
 * is read in the browser like one chosen by hand.
 */

/** Whether its PDF can be read: a bank with no reader (Popular, for now) is only dismissed. */
export function canReadStatementFrom(bankId: string | null | undefined): boolean {
  return Boolean(bankId) && PDF_STATEMENT_BANKS.includes(bankId as string)
}

/** Why the PDF could not be brought, each with its own words and way out. */
export type MailStatementFailure =
  /** 422: the email has no PDF attached. */
  | 'noPdf'
  /** 410: the raw email is no longer kept. */
  | 'gone'
  /** 404 / 409: already imported or dismissed (or never this person's). */
  | 'resolved'
  /** 401: the session ended. */
  | 'signedOut'
  /** No answer, or one this screen does not know: trying again may work. */
  | 'offline'

/** statement-attachment's error (status and `{ error }` code) as what the screen says. */
export function mailStatementFailure(status: number | null, code: string | null | undefined): MailStatementFailure {
  if (status === 422 || code === 'statement_pdf_missing') return 'noPdf'
  if (status === 410 || code === 'inbound_email_raw_gone') return 'gone'
  if (status === 404 || status === 409 || code === 'inbound_email_not_found' || code === 'not_a_pending_statement') return 'resolved'
  if (status === 401 || code === 'not_authenticated') return 'signedOut'
  return 'offline'
}

/** The attachment's file name from content-disposition; the statement's own words otherwise. */
export function attachmentFileName(contentDisposition: string | null | undefined, fallback: string): string {
  const name = contentDisposition?.match(/filename="([^"]+)"/i)?.[1]?.trim()
  return name || fallback
}
