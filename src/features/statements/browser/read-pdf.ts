import type { PdfTextItem } from '@/features/statements/core/pdf/text-rows'

/**
 * - password_required: the PDF has a password and none was given (APAP, BHD): ask for it.
 * - wrong_password: the password given does not open it: say so and let the person retry.
 * - unreadable_file: not a PDF, damaged, or the reader could not load.
 */
export type PdfReadErrorCode = 'password_required' | 'wrong_password' | 'unreadable_file'

export class PdfReadError extends Error {
  constructor(
    public readonly code: PdfReadErrorCode,
    message?: string,
  ) {
    super(message ?? code)
    this.name = 'PdfReadError'
  }
}

/**
 * What pdf.js's error means for the person. pdf.js throws a PasswordException with code 1
 * (NEED_PASSWORD) or 2 (INCORRECT_PASSWORD); a wrong password typed by the person can also come
 * back as "needs a password", so a password that was given and did not open it is always wrong.
 */
export function pdfErrorCode(err: unknown, passwordGiven: boolean): PdfReadErrorCode {
  if (err instanceof Error && err.name === 'PasswordException') {
    return passwordGiven ? 'wrong_password' : 'password_required'
  }
  return 'unreadable_file'
}

export interface ReadPdfOptions {
  /**
   * The statement's password, typed by the person. It stays in this function's memory: it is
   * never stored, logged or sent anywhere (docs/propuestas/importar-estados-de-cuenta.md §5.1).
   */
  password?: string
}

/**
 * The positioned text of a PDF, read in the browser: the file never leaves the device. unpdf (MIT,
 * pdf.js) loads only when a PDF is picked.
 */
export async function readPdfTextItems(buffer: ArrayBuffer, options: ReadPdfOptions = {}): Promise<PdfTextItem[]> {
  let unpdf: typeof import('unpdf')
  try {
    unpdf = await import('unpdf')
  } catch {
    throw new PdfReadError('unreadable_file')
  }

  const password = options.password ? options.password : undefined
  let pdf: Awaited<ReturnType<typeof unpdf.getDocumentProxy>>
  try {
    pdf = await unpdf.getDocumentProxy(new Uint8Array(buffer), password ? { password } : undefined)
  } catch (err) {
    throw new PdfReadError(pdfErrorCode(err, Boolean(password)))
  }

  const items: PdfTextItem[] = []
  for (let page = 1; page <= pdf.numPages; page++) {
    const content = await (await pdf.getPage(page)).getTextContent()
    for (const item of content.items) {
      if (!('str' in item) || !item.str.trim()) continue
      items.push({ page, x: Math.round(item.transform[4]), y: Math.round(item.transform[5]), text: item.str })
    }
  }
  return items
}

type LocalTestPdfReader = (file: File, options: ReadPdfOptions) => Promise<PdfTextItem[]>

function getLocalhostTestPdfReader(): LocalTestPdfReader | null {
  if (typeof window === 'undefined') return null
  const host = window.location.hostname
  if (host !== 'localhost' && host !== '127.0.0.1') return null
  const candidate = (window as unknown as { __ybankTestPdfReader?: unknown }).__ybankTestPdfReader
  return typeof candidate === 'function' ? (candidate as LocalTestPdfReader) : null
}

export async function readPdfTextItemsFromFile(file: File, options: ReadPdfOptions = {}): Promise<PdfTextItem[]> {
  const testReader = getLocalhostTestPdfReader()
  if (testReader) {
    try {
      return await testReader(file, options)
    } catch (err) {
      if (err instanceof PdfReadError) throw err
      const code = (err as { code?: unknown } | null)?.code
      if (code === 'password_required' || code === 'wrong_password' || code === 'unreadable_file') {
        throw new PdfReadError(code)
      }
      throw new PdfReadError('unreadable_file')
    }
  }
  return readPdfTextItems(await file.arrayBuffer(), options)
}
