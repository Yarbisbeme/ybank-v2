import { describe, expect, it } from 'vitest'
import { decodeEmail } from './decode'
import { markedHeaders } from './oversized'

const HEADERS = [
  'From: Banco Demo <alertas@demo-bank.test>',
  'Subject: =?utf-8?Q?Estado_de_cuenta_de_noviembre?=',
  'Date: Wed, 25 Nov 2026 14:05:00 -0400',
  'Message-ID: <big1@demo-bank.test>',
  'Content-Type: multipart/mixed; boundary="b1"',
]

/** The raw email in small chunks; counts how many the reader asked for. */
function stream(raw: string, chunk = 7) {
  const bytes = new TextEncoder().encode(raw)
  const state = { pulled: 0, cancelled: false }
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      const at = state.pulled * chunk
      if (at >= bytes.length) return controller.close()
      state.pulled += 1
      controller.enqueue(bytes.slice(at, at + chunk))
    },
    cancel() {
      state.cancelled = true
    },
  })
  return { body, state }
}

describe('markedHeaders', () => {
  it.each([['CRLF', '\r\n'], ['bare LF', '\n']])('keeps who, what and when, and drops the body (%s)', async (_name, eol) => {
    const raw = [...HEADERS, '', '--b1', 'Content-Type: text/plain', '', 'CUERPO', '--b1--'].join(eol)
    const bytes = await markedHeaders(stream(raw).body, 15_000_000)
    expect(new TextDecoder().decode(bytes)).not.toContain('CUERPO')
    expect(await decodeEmail(bytes)).toMatchObject({
      oversized: true,
      messageId: 'big1@demo-bank.test',
      fromDomain: 'demo-bank.test',
      subject: 'Estado de cuenta de noviembre',
      sentAt: '2026-11-25T18:05:00.000Z',
    })
  })

  it('stops reading when the body starts', async () => {
    const { body, state } = stream([...HEADERS, '', 'x'.repeat(100_000)].join('\r\n'))
    await markedHeaders(body, 15_000_000)
    expect(state.cancelled).toBe(true)
    expect(state.pulled * 7).toBeLessThan(1_000)
  })

  it('does not read without end a stream with no body, nor keeps half a header', async () => {
    const { body } = stream(`${HEADERS[0]}\r\nX-Long: ${'y'.repeat(400_000)}`, 4096)
    const bytes = await markedHeaders(body, 15_000_000)
    expect(bytes.length).toBeLessThan(1_000)
    expect((await decodeEmail(bytes)).fromAddress).toBe('alertas@demo-bank.test')
  })
})

it('an ordinary email is not marked', async () => {
  expect((await decodeEmail([...HEADERS, '', 'hola'].join('\r\n'))).oversized).toBeUndefined()
})
