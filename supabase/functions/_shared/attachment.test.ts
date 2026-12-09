import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { handleStatementAttachment, type AttachmentDeps } from './attachment'

const ME = '00000000-0000-0000-0000-0000000000f1'
const EMAIL = 'f1000000-0000-0000-0000-000000000001'
// Fictitious statement email (AGENTS.md §8).
const RAW = new Uint8Array(readFileSync(join(process.cwd(), 'src/features/ingestion/core/banks/__fixtures__/lafise/07.eml')))

type Row = Awaited<ReturnType<AttachmentDeps['email']>>
function deps(row: Row, raw = RAW): AttachmentDeps {
  return {
    userIdFromToken: async (t) => (t === 'good' ? ME : null),
    email: async (id) => (id === EMAIL ? row : null),
    download: async () => raw,
  }
}
const pending: Row = { user_id: ME, status: 'needs_review', reason_code: 'statement_received', storage_path: 'u/1.eml' }
const ask = (d: AttachmentDeps, token: string | null = 'good', body: unknown = { emailId: EMAIL }) =>
  handleStatementAttachment(
    new Request('https://fn.test/statement-attachment', {
      method: 'POST',
      headers: token ? { authorization: `Bearer ${token}` } : {},
      body: JSON.stringify(body),
    }),
    d,
  )
const code = async (r: Response) => ((await r.json()) as { error: string }).error

describe('statement-attachment', () => {
  it('hands its owner the PDF of a pending statement notice', async () => {
    const r = await ask(deps(pending))
    expect(r.status).toBe(200)
    expect(r.headers.get('content-type')).toBe('application/pdf')
    expect(new TextDecoder().decode(new Uint8Array(await r.arrayBuffer()).slice(0, 5))).toBe('%PDF-')
  })

  it('without a valid session: 401', async () => {
    expect((await ask(deps(pending), null)).status).toBe(401)
    expect((await ask(deps(pending), 'bad')).status).toBe(401)
  })

  it("someone else's email answers as if it did not exist", async () => {
    const r = await ask(deps({ ...pending, user_id: '00000000-0000-0000-0000-0000000000f2' }))
    expect([r.status, await code(r)]).toEqual([404, 'inbound_email_not_found'])
  })

  it('only a pending statement notice: not a movement email, not one already imported', async () => {
    expect((await ask(deps({ ...pending, reason_code: 'forwarded_email' }))).status).toBe(409)
    expect((await ask(deps({ ...pending, status: 'dismissed' }))).status).toBe(409)
  })

  it('raw email already deleted: 410; an email with no PDF: 422; a bad id: 400', async () => {
    expect((await ask(deps({ ...pending, storage_path: null }))).status).toBe(410)
    const noPdf = new TextEncoder().encode('From: <a@b.test>\r\nSubject: x\r\n\r\nhola')
    expect(await code(await ask(deps(pending, noPdf)))).toBe('statement_pdf_missing')
    expect((await ask(deps(pending), 'good', { emailId: 'x' })).status).toBe(400)
  })

  it('answers the browser preflight', async () => {
    const r = await handleStatementAttachment(new Request('https://fn.test/x', { method: 'OPTIONS' }), deps(pending))
    expect(r.status).toBe(204)
    expect(r.headers.get('access-control-allow-headers')).toContain('authorization')
  })
})
