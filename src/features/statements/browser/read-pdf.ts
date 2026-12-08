import type { PdfTextItem } from '@/features/statements/core/pdf/text-rows'

export type PdfReadErrorCode = 'password_required' | 'unreadable_file'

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
 * The positioned text of a PDF, read in the browser: the file never leaves the device. unpdf (MIT,
 * pdf.js) loads only when a PDF is picked. A password-protected PDF (APAP, BHD) is reported, not
 * guessed: reading it is phase C.
 */
export async function readPdfTextItems(buffer: ArrayBuffer): Promise<PdfTextItem[]> {
  let unpdf: typeof import('unpdf')
  try {
    unpdf = await import('unpdf')
  } catch {
    throw new PdfReadError('unreadable_file')
  }

  let pdf: Awaited<ReturnType<typeof unpdf.getDocumentProxy>>
  try {
    pdf = await unpdf.getDocumentProxy(new Uint8Array(buffer))
  } catch (err) {
    if (err instanceof Error && err.name === 'PasswordException') {
      throw new PdfReadError('password_required')
    }
    throw new PdfReadError('unreadable_file')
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

export async function readPdfTextItemsFromFile(file: File): Promise<PdfTextItem[]> {
  return readPdfTextItems(await file.arrayBuffer())
}
