import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { decodeEmail, type DecodedEmail } from '../mime/decode'
import { parseEmail } from '../parse'
import { ADAPTERS } from '../banks/index'
import { forwardDate, readForwardHeaders, unwrapForward } from './unwrap'

/**
 * Every anonymised bank fixture, forwarded by hand the way Gmail (web and app) does it, in English
 * and in Spanish, must give the same result as the original, except that a parsed movement goes
 * to review (reason forwarded_email) instead of being recorded.
 */
const DIR = join(process.cwd(), 'src/features/ingestion/core/banks/__fixtures__')
const expected = JSON.parse(readFileSync(join(DIR, 'expected.json'), 'utf8')) as Record<
  string,
  { status: string; templateId?: string; reason?: string; event?: unknown }
>

type Lang = 'en' | 'es'
const EN_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const ES_DAYS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb']
const EN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const ES_MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sept', 'oct', 'nov', 'dic']

/** The date line Gmail writes, in the forwarder's time (RD, UTC-4). */
function gmailDate(iso: string, lang: Lang): string {
  const rd = new Date(new Date(iso).getTime() - 4 * 3600 * 1000)
  const [d, m, y, h, min, wd] = [rd.getUTCDate(), rd.getUTCMonth(), rd.getUTCFullYear(), rd.getUTCHours(), rd.getUTCMinutes(), rd.getUTCDay()]
  const mm = String(min).padStart(2, '0')
  if (lang === 'es') return `${ES_DAYS[wd]}, ${d} ${ES_MONTHS[m]} ${y} a las ${h}:${mm}`
  return `${EN_DAYS[wd]}, ${EN_MONTHS[m]} ${d}, ${y} at ${h % 12 || 12}:${mm} ${h < 12 ? 'AM' : 'PM'}`
}

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64').replace(/.{76}/g, '$&\r\n')

/** A raw .eml as Gmail sends a hand-made forward of `original`. */
function gmailForward(original: DecodedEmail, lang: Lang): string {
  const L = lang === 'es'
    ? { marker: '---------- Mensaje reenviado ---------', from: 'De', date: 'Fecha', subject: 'Asunto', to: 'Para' }
    : { marker: '---------- Forwarded message ---------', from: 'From', date: 'Date', subject: 'Subject', to: 'To' }
  const date = gmailDate(original.sentAt ?? '2026-11-30T16:00:00Z', lang)
  const sender = original.fromAddress ?? 'banco@example.com'
  const body = (original.html ?? '').match(/<body[^>]*>([\s\S]*)<\/body>/i)?.[1] ?? original.html ?? ''
  const html =
    `<div dir="ltr"><br><br><div class="gmail_quote gmail_quote_container"><div dir="ltr" class="gmail_attr">${L.marker}<br>` +
    `${L.from}: <strong class="gmail_sendername" dir="auto">Banco</strong> <span dir="auto">&lt;<a href="mailto:${sender}">${sender}</a>&gt;</span><br>` +
    `${L.date}: ${date}<br>${L.subject}: ${escape(original.subject)}<br>${L.to}: &lt;<a href="mailto:cliente@example.com">cliente@example.com</a>&gt;<br></div><br><br>` +
    `${body}</div></div>`
  const text = original.text
    ? `${L.marker}\n${L.from}: Banco <${sender}>\n${L.date}: ${date}\n${L.subject}: ${original.subject}\n${L.to}: <cliente@example.com>\n\n\n${original.text}`
    : null
  const parts = [
    ...(text ? [`Content-Type: text/plain; charset="UTF-8"\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64(text)}`] : []),
    `Content-Type: text/html; charset="UTF-8"\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64(html)}`,
  ]
  return [
    'From: Cliente Demo <cliente@example.com>',
    'To: <alias@ybankapp.com>',
    `Subject: =?UTF-8?B?${Buffer.from(`Fwd: ${original.subject}`, 'utf8').toString('base64')}?=`,
    'Date: Tue, 1 Dec 2026 15:00:00 +0000',
    'Message-ID: <forward-test@example.com>',
    'MIME-Version: 1.0',
    'Content-Type: multipart/alternative; boundary="fwd-boundary"',
    '',
    ...parts.map((p) => `--fwd-boundary\r\n${p}`),
    '--fwd-boundary--',
    '',
  ].join('\r\n')
}

const fixtures = Object.keys(expected).sort()

describe('hand-forwarded bank emails', () => {
  for (const lang of ['en', 'es'] as const) {
    it.each(fixtures)(`%s forwarded (${lang})`, async (name) => {
      const original = await decodeEmail(readFileSync(join(DIR, name)))
      const { result } = await parseEmail(gmailForward(original, lang), ADAPTERS)
      const want = expected[name]
      expect(result.templateId).toBe(want.templateId)
      expect(result.trace[0]).toEqual({ field: 'forwardedFrom', rule: 'forward:headers', value: original.fromAddress })
      if (want.status === 'parsed') {
        // Same movement, but never recorded on its own.
        expect(result.status).toBe('needs_review')
        expect(result.reason).toBe('forwarded_email')
        expect(result.event).toEqual(want.event)
      } else {
        expect(result.status).toBe(want.status)
        expect(result.reason).toBe(want.reason)
      }
    })
  }

  it('only fixtures from every bank directory are covered', () => {
    const banks = readdirSync(DIR).filter((d) => !d.includes('.'))
    expect(new Set(fixtures.map((f) => f.split('/')[0]))).toEqual(new Set(banks))
  })
})

/** A forward from Gmail's mobile app: "Fwd:" and the original body in gmail_quote, no header block. */
function gmailAppForward(original: DecodedEmail): string {
  const body = (original.html ?? '').match(/<body[^>]*>([\s\S]*)<\/body>/i)?.[1] ?? original.html ?? ''
  const html = `<div dir="ltr"><div class="gmail_quote gmail_quote_container"><br>${body}</div></div>`
  const parts = [
    ...(original.text ? [`Content-Type: text/plain; charset="UTF-8"\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64(original.text)}`] : []),
    `Content-Type: text/html; charset="UTF-8"\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64(html)}`,
  ]
  return [
    'From: Cliente Demo <cliente@example.com>',
    'To: <alias@ybankapp.com>',
    `Subject: =?UTF-8?B?${Buffer.from(`Fwd: ${original.subject}`, 'utf8').toString('base64')}?=`,
    // The forward is sent right after the bank's email: the only date the forward keeps.
    `Date: ${new Date(original.sentAt ?? '2026-11-30T16:00:00Z').toUTCString()}`,
    'MIME-Version: 1.0',
    'Content-Type: multipart/alternative; boundary="app-boundary"',
    '',
    ...parts.map((p) => `--app-boundary\r\n${p}`),
    '--app-boundary--',
    '',
  ].join('\r\n')
}

describe('forwards from the Gmail app (no header block)', () => {
  it.each(fixtures)('%s', async (name) => {
    const original = await decodeEmail(readFileSync(join(DIR, name)))
    const { result } = await parseEmail(gmailAppForward(original), ADAPTERS)
    const want = expected[name]
    // The bank is recognised from the body (its links) and the template; never recorded on its own.
    expect(result.trace[0]).toMatchObject({ field: 'forwardedFrom', rule: 'forward:body' })
    expect(result.templateId).toBe(want.templateId)
    if (want.status === 'parsed') {
      expect(result.status).toBe('needs_review')
      expect(result.reason).toBe('forwarded_email')
      expect(result.event).toEqual(want.event)
    } else {
      expect(result.status).toBe(want.status)
    }
  })

  it('a forward whose body names no known bank stays unknown', async () => {
    const raw = [
      'From: Cliente Demo <cliente@example.com>', 'Subject: Fwd: Hola', 'Date: Tue, 1 Dec 2026 15:00:00 +0000',
      'Content-Type: text/html; charset="UTF-8"', '',
      '<div class="gmail_quote">Monto: RD$ 100.00 en https://tienda.example.com/</div>', '',
    ].join('\r\n')
    const { result } = await parseEmail(raw, ADAPTERS)
    expect(result.status).toBe('unknown_template')
  })
})

describe('forward headers', () => {
  it('reads Gmail English and Spanish dates in RD time', () => {
    expect(forwardDate('Sun, Nov 29, 2026 at 5:28 PM')).toBe('2026-11-29T21:28:00.000Z')
    expect(forwardDate('dom, 29 nov 2026 a las 17:28')).toBe('2026-11-29T21:28:00.000Z')
    expect(forwardDate('domingo, 29 de noviembre de 2026, 5:28 p. m.')).toBe('2026-11-29T21:28:00.000Z')
    expect(forwardDate('sin fecha')).toBeUndefined()
  })

  it('reads the innermost block and its sender', () => {
    const h = readForwardHeaders([
      'mira esto',
      '---------- Forwarded message ---------',
      'From: Banco Demo <Alertas@Banco-Demo.test>',
      'Date: Sun, Nov 29, 2026 at 5:28 PM',
      'Subject: Consumo',
      'To: <cliente@example.com>',
      '',
      'Monto: RD$ 100.00',
    ])
    expect(h).toEqual({ fromAddress: 'alertas@banco-demo.test', subject: 'Consumo', sentAt: '2026-11-29T21:28:00.000Z', bodyStart: 6 })
  })

  it('is not a forward without the block, or without a sender in it', () => {
    const base: DecodedEmail = { messageId: null, fromAddress: 'cliente@example.com', fromDomain: 'example.com', subject: 'Hola', sentAt: null, html: null, text: 'Hola, ¿cómo estás?' }
    expect(unwrapForward(base)).toBeNull()
    expect(unwrapForward({ ...base, text: '---------- Forwarded message ---------\nSubject: algo\n\ncuerpo' })).toBeNull()
  })

  it('a plain-text forward (no Gmail layout) keeps only the original body', () => {
    const inner = unwrapForward({
      messageId: null, fromAddress: 'cliente@example.com', fromDomain: 'example.com', subject: 'RV: Consumo', sentAt: null, html: null,
      text: 'Begin forwarded message:\n\nFrom: Banco Demo <alertas@banco-demo.test>\nSubject: Consumo\nDate: Sun, Nov 29, 2026 at 5:28 PM\n\nMonto: RD$ 100.00',
    })
    expect(inner).toMatchObject({ fromDomain: 'banco-demo.test', subject: 'Consumo', text: 'Monto: RD$ 100.00', sentAt: '2026-11-29T21:28:00.000Z' })
  })
})

/** The date line Outlook writes, in the forwarder's time (RD, UTC-4). */
function outlookDate(iso: string, lang: Lang): string {
  const rd = new Date(new Date(iso).getTime() - 4 * 3600 * 1000)
  const [d, m, y, h, min] = [rd.getUTCDate(), rd.getUTCMonth(), rd.getUTCFullYear(), rd.getUTCHours(), rd.getUTCMinutes()]
  const mm = String(min).padStart(2, '0')
  const ES_LONG = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
  const EN_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
  if (lang === 'es') return `lunes, ${d} de ${ES_LONG[m]} de ${y} ${h}:${mm}`
  return `Monday, ${EN_LONG[m]} ${d}, ${y} ${h % 12 || 12}:${mm} ${h < 12 ? 'AM' : 'PM'}`
}

/**
 * A raw .eml as Outlook (desktop or web) sends a hand-made forward: an <hr> and div#divRplyFwdMsg in
 * the HTML, a rule of underscores in the plain text, no marker line. `withText` false: HTML only.
 */
function outlookForward(original: DecodedEmail, lang: Lang, withText: boolean): string {
  const L = lang === 'es'
    ? { from: 'De', date: 'Enviado', to: 'Para', subject: 'Asunto', prefix: 'RV' }
    : { from: 'From', date: 'Sent', to: 'To', subject: 'Subject', prefix: 'FW' }
  const date = outlookDate(original.sentAt ?? '2026-11-30T16:00:00Z', lang)
  const sender = original.fromAddress ?? 'banco@example.com'
  const body = (original.html ?? '').match(/<body[^>]*>([\s\S]*)<\/body>/i)?.[1] ?? original.html ?? ''
  const html =
    `<html><body><div dir="ltr"><br></div>` +
    `<hr style="display:inline-block;width:98%" tabindex="-1">` +
    `<div id="divRplyFwdMsg" dir="ltr"><font face="Calibri, sans-serif" style="font-size:11pt" color="#000000">` +
    `<b>${L.from}:</b> Banco &lt;${sender}&gt;<br><b>${L.date}:</b> ${date}<br><b>${L.to}:</b> Cliente Demo &lt;cliente@example.com&gt;<br>` +
    `<b>${L.subject}:</b> ${escape(original.subject)}</font><div>&nbsp;</div></div>` +
    `${body}</body></html>`
  const text = withText && original.text
    ? `\n________________________________\n${L.from}: Banco <${sender}>\n${L.date}: ${date}\n${L.to}: Cliente Demo <cliente@example.com>\n${L.subject}: ${original.subject}\n\n${original.text}`
    : null
  const parts = [
    ...(text ? [`Content-Type: text/plain; charset="UTF-8"\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64(text)}`] : []),
    `Content-Type: text/html; charset="UTF-8"\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64(html)}`,
  ]
  return [
    'From: Cliente Demo <cliente@example.com>',
    'To: <alias@ybankapp.com>',
    `Subject: =?UTF-8?B?${Buffer.from(`${L.prefix}: ${original.subject}`, 'utf8').toString('base64')}?=`,
    'Date: Tue, 1 Dec 2026 15:00:00 +0000',
    'Message-ID: <outlook-forward-test@example.com>',
    'MIME-Version: 1.0',
    'Content-Type: multipart/alternative; boundary="ol-boundary"',
    '',
    ...parts.map((p) => `--ol-boundary\r\n${p}`),
    '--ol-boundary--',
    '',
  ].join('\r\n')
}

describe('hand-forwarded bank emails from Outlook (QA, 2026-12-08)', () => {
  for (const lang of ['es', 'en'] as const) {
    for (const withText of [true, false]) {
      it.each(fixtures)(`%s forwarded from Outlook (${lang}, ${withText ? 'with text' : 'HTML only'})`, async (name) => {
        const original = await decodeEmail(readFileSync(join(DIR, name)))
        const { result } = await parseEmail(outlookForward(original, lang, withText), ADAPTERS)
        const want = expected[name]
        expect(result.templateId).toBe(want.templateId)
        expect(result.trace[0]).toEqual({ field: 'forwardedFrom', rule: 'forward:headers', value: original.fromAddress })
        if (want.status === 'parsed') {
          expect(result.status).toBe('needs_review')
          expect(result.reason).toBe('forwarded_email')
          expect(result.event).toEqual(want.event)
        } else {
          expect(result.status).toBe(want.status)
          expect(result.reason).toBe(want.reason)
        }
      })
    }
  }

  it('a line of underscores without a sender after it is not a forward', () => {
    expect(readForwardHeaders(['Gracias', '________________________________', 'Firma de la persona'])).toBeNull()
  })
})
