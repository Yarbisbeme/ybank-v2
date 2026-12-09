import PostalMime from 'postal-mime'

export interface StatementPdf {
  filename: string
  bytes: Uint8Array<ArrayBuffer>
}

const isPdfMagic = (b: Uint8Array) => b.length >= 4 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46

/**
 * The statement PDF attached to a bank email (statements phase F). Banks label it differently:
 * application/pdf, or application/octet-stream with a .pdf name (BHD), so the name and the
 * file's own "%PDF" header count too. Null when the email carries none.
 */
export async function statementPdf(raw: string | ArrayBuffer | Uint8Array): Promise<StatementPdf | null> {
  const email = await PostalMime.parse(raw)
  for (const a of email.attachments ?? []) {
    const bytes = typeof a.content === 'string' ? new TextEncoder().encode(a.content) : new Uint8Array(a.content)
    if (/pdf/i.test(a.mimeType ?? '') || /\.pdf$/i.test(a.filename ?? '') || isPdfMagic(bytes)) {
      return { filename: a.filename || 'estado.pdf', bytes }
    }
  }
  return null
}
