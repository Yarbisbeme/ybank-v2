/**
 * Text anonymisation for bank-email fixtures (doc 06 §5). Pure functions, used by
 * anonymize-emails.ts and tested in anonymize.test.ts. The goal is a fixture that keeps the
 * STRUCTURE the parser reads (labels, formats, dates, merchants) while every personal value is
 * replaced by a fictitious one of the same shape. A human still reviews every output.
 */

export interface Anonymizer {
  /** Replaces personal data in a piece of visible text. */
  text(input: string): string
  /** Replaces the value next to a label that names a person (Beneficiario, Titular…). */
  labelValue(label: string, value: string): string
  /** Keeps only scheme + host of a URL (paths and query strings carry ids and tokens). */
  url(input: string): string
  /**
   * HTML splits sentences across nodes ("por parte de <b>Name</b>"). True when a piece of text
   * ends right before a person's name, so the next piece must start with one.
   */
  endsBeforePerson(input: string): boolean
  /** Replaces the name a piece of text starts with, then scrubs the rest. */
  leadingPerson(input: string): string
}

export interface AnonymizerOptions {
  /** Names of the account holder (from the To header or given by hand). */
  names: string[]
  /** Email addresses that are not personal (the bank's own), kept as they are. */
  keepEmailDomains: string[]
  /** Source of randomness (injectable for tests). */
  random?: () => number
}

export const FAKE_PERSON = 'Persona Demo'
export const FAKE_CLIENT = 'Cliente Demo'
export const FAKE_EMAIL = 'cliente@example.com'

const MONTHS = 'enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre|ene|feb|mar|abr|may|jun|jul|ago|sep|sept|set|oct|nov|dic|january|february|march|april|june|july|august|september|october|november|december|jan|apr|aug|dec'

// Dates and times are kept: the parser needs them and alone they identify nobody.
const PROTECTED = new RegExp(
  [
    String.raw`\b\d{1,2}[/-]\d{1,2}[/-](?:\d{4}|\d{2})\b`,
    String.raw`\b\d{4}-\d{1,2}-\d{1,2}\b`,
    String.raw`\b\d{1,2}(?:\s+de)?[\s-]+(?:${MONTHS})\.?(?:\s+de(?:l)?)?[\s-]+\d{4}\b`,
    String.raw`\b(?:${MONTHS})\.?\s+\d{1,2},?\s+\d{4}\b`,
    String.raw`\b\d{1,2}:\d{2}(?::\d{2})?(?:\s*[ap]\.?\s?m\.?)?`,
  ].join('|'),
  'gi',
)

// Free text the customer typed (motive, concept…) can name anyone: replaced as a whole.
const FREE_TEXT_LABEL = /^(motivo|concepto|descripci[oó]n|comentario|referencia del cliente|nota para)/i
// "a la cuenta 1234567890 de Juan", "a nombre de Juan Pérez": a person after an account.
// …and after verbs of sending: "por parte de Juan A Pérez", "realizado por Juan" (single-letter
// initials included, they are part of the name).
const PERSON_CUE = String.raw`(?:\b[Aa] la cuenta\s+[\d*Xx#-]{3,}\s+de|\b[Cc]uenta\s+[\d*Xx#-]{3,}\s+de|\b[Aa] nombre de|\b[Pp]or parte de|\b(?:[Rr]ealizad[oa]|[Ee]nviad[oa]|[Pp]agad[oa]|[Tt]ransferid[oa]) por)`
const PERSON_NAME = String.raw`[\p{Lu}][\p{L}'.-]*(?:\s+[\p{Lu}][\p{L}'.-]*){0,4}`
const PERSON_AFTER_ACCOUNT = new RegExp(`(${PERSON_CUE}\\s+)(${PERSON_NAME})`, 'gu')
const ENDS_BEFORE_PERSON = new RegExp(`${PERSON_CUE}\\s*$`, 'u')
const LEADING_PERSON = new RegExp(`^(\\s*)(${PERSON_NAME})`, 'u')
// "el motivo fue 'Envío a Juan'", "concepto: “Pago Juan”".
const QUOTED_FREE_TEXT = /(\b(?:motivo|concepto|descripci[oó]n|comentario)(?:\s+fue)?\s*:?\s*)(['"“‘«])([^'"”’»]*)(['"”’»])/giu
export const FAKE_FREE_TEXT = 'Detalle demo'

const PERSON_LABEL = /(beneficiari|destinatari|titular|nombre|cliente|ordenante|remitente|enviado por|realizado por|recibido de|de parte de|por parte de|a favor de|pagador|deudor|socio|afiliado)/i
// "Estimado (a) JUAN PEREZ G": the "(a)" and one- or two-letter initials belong to the greeting and
// the name. Words are joined by a single space so the sentence that follows ("  Le informamos")
// is not taken for a surname; a line break ends the greeting.
const GREETING = /\b((?:Estimad[oa]s?|Apreciad[oa]s?|Querid[oa]s?)(?:\s*\([ao]s?\))?|Hola|Sr\.?|Sra\.?|Srta\.?|Señor(?:a)?|Don|Doña)([ \t ,:]+)((?:[A-ZÁÉÍÓÚÑ][\p{L}'-]*)(?:[  ](?:de[  ](?:la[  ])?)?[A-ZÁÉÍÓÚÑ][\p{L}'-]*){0,8})/gu
// "Origen"/"Destino" hold an account ("Cuenta de Ahorros •••• 1234", "Visa *1234") or a person,
// sometimes followed by their account ("JUAN PEREZ, Cuenta de ahorro DOP ** - 1234").
const PARTY_LABEL = /^\s*(origen|destino)\s*:?\s*$/i
const ACCOUNT_WORDS = /(cuenta|tarjeta|visa|master|amex|ahorro|corriente|pr[eé]stamo|[*•\d])/i
const EMAIL = /[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)/g
// Mixed letter+digit codes (references, authorisations, tokens).
const CODE = /\b(?=[A-Za-z0-9]*\d)(?=[A-Za-z0-9]*[A-Za-z])[A-Za-z0-9]{6,}\b/g
// A number: digits optionally joined by . , - or spaces inside the number (1,250.00 · 809-555-1234).
const NUMBER = /\d(?:[\d]|[.,-](?=\d))*/g

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function createAnonymizer(options: AnonymizerOptions): Anonymizer {
  const random = options.random ?? Math.random
  const digitMap = new Map<string, string>()
  const codeMap = new Map<string, string>()
  const keepDomains = options.keepEmailDomains.map((d) => d.toLowerCase())

  const nameParts = [...new Set(options.names.flatMap((n) => n.split(/\s+/)).map((p) => p.trim()).filter((p) => p.length >= 3))]
  const namePattern = nameParts.length
    ? new RegExp(`\\b(?:${nameParts.map(escapeRegExp).sort((a, b) => b.length - a.length).join('|')})\\b`, 'giu')
    : null

  const randomDigit = (nonZero: boolean) => String(Math.floor(random() * (nonZero ? 9 : 10)) + (nonZero ? 1 : 0))

  /** Same digits in -> same fictitious digits out, so one account looks the same in every email. */
  function fakeDigits(digits: string): string {
    const known = digitMap.get(digits)
    if (known) return known
    // Never a real number seen in the samples, so a fake value cannot be mistaken for (or be) one.
    let out = ''
    for (let attempt = 0; attempt < 20 && (out === '' || digitMap.has(out)); attempt++) {
      out = [...digits].map((d, i) => (i === 0 && d !== '0' ? randomDigit(true) : randomDigit(false))).join('')
    }
    if (out === digits) out = [...digits].map((d) => String((Number(d) + 1) % 10)).join('')
    digitMap.set(digits, out)
    return out
  }

  function replaceNumber(token: string): string {
    const digits = token.replace(/\D/g, '')
    // Short standalone numbers (days, instalments, "24 horas") and plain years are not personal.
    if (digits.length <= 2 && token === digits) return token
    if (/^(19|20)\d{2}$/.test(token)) return token
    const fake = fakeDigits(digits)
    let i = 0
    return token.replace(/\d/g, () => fake[i++])
  }

  function replaceCode(token: string): string {
    const known = codeMap.get(token)
    if (known) return known
    const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ'
    const out = [...token]
      .map((c) => (/\d/.test(c) ? randomDigit(false) : /[a-z]/.test(c) ? letters[Math.floor(random() * letters.length)].toLowerCase() : letters[Math.floor(random() * letters.length)]))
      .join('')
    codeMap.set(token, out)
    return out
  }

  function scrubFree(text: string): string {
    let out = text
      .replace(QUOTED_FREE_TEXT, (_m, lead: string, open: string, _body: string, close: string) => `${lead}${open}${FAKE_FREE_TEXT}${close}`)
      .replace(PERSON_AFTER_ACCOUNT, (_m, lead: string) => `${lead}${FAKE_PERSON}`)
    out = out.replace(EMAIL, (match, domain: string) =>
      keepDomains.some((d) => domain.toLowerCase() === d || domain.toLowerCase().endsWith(`.${d}`)) ? match : FAKE_EMAIL,
    )
    if (namePattern) out = out.replace(namePattern, (m) => (m === m.toUpperCase() ? FAKE_CLIENT.toUpperCase() : FAKE_CLIENT))
    // The whole name, even when the holder's parts were already replaced: an initial the name list
    // does not cover ("CLIENTE DEMO YA") must not survive.
    out = out.replace(GREETING, (_m, greet: string, sep: string, name: string) =>
      `${greet}${sep}${name === name.toUpperCase() && /\p{Lu}{2}/u.test(name) ? FAKE_CLIENT.toUpperCase() : FAKE_CLIENT}`,
    )
    out = out.replace(CODE, replaceCode)
    out = out.replace(NUMBER, replaceNumber)
    return out
  }

  function text(input: string): string {
    // Protected spans (dates, times) pass through; everything between them is scrubbed.
    let out = ''
    let last = 0
    for (const m of input.matchAll(PROTECTED)) {
      out += scrubFree(input.slice(last, m.index)) + m[0]
      last = (m.index ?? 0) + m[0].length
    }
    return out + scrubFree(input.slice(last))
  }

  function labelValue(label: string, value: string): string {
    if (FREE_TEXT_LABEL.test(label.trim()) && /\p{L}/u.test(value)) return FAKE_FREE_TEXT
    if (PARTY_LABEL.test(label)) {
      const [head, ...rest] = value.split(',')
      if (!/\p{L}/u.test(head) || ACCOUNT_WORDS.test(head)) return text(value)
      const person = head.trim() === head.trim().toUpperCase() ? FAKE_PERSON.toUpperCase() : FAKE_PERSON
      return `${head.match(/^\s*/)?.[0] ?? ''}${person}${rest.length ? `,${text(rest.join(','))}` : ''}`
    }
    if (!PERSON_LABEL.test(label) || !/\p{L}/u.test(value)) return text(value)
    // Keep any account digits next to the name ("JUAN PEREZ ****1234"), fictitious.
    const tail = value.match(/[\s*xX#-]*\d[\d\s*xX#-]*$/)?.[0] ?? ''
    const upper = value === value.toUpperCase()
    return `${upper ? FAKE_PERSON.toUpperCase() : FAKE_PERSON}${tail ? text(tail) : ''}`
  }

  function url(input: string): string {
    const m = input.trim().match(/^(https?:)?\/\/([^/?#]+)/i)
    if (m) return `${m[1] ?? 'https:'}//${m[2].replace(/^[^@]*@/, '')}/`
    if (/^mailto:/i.test(input)) return `mailto:${FAKE_EMAIL}`
    if (/^(cid:|data:)/i.test(input)) return ''
    return input.startsWith('#') ? input : ''
  }

  function endsBeforePerson(input: string): boolean {
    return ENDS_BEFORE_PERSON.test(input)
  }

  function leadingPerson(input: string): string {
    const m = input.match(LEADING_PERSON)
    if (!m) return text(input)
    return `${m[1]}${FAKE_PERSON}${text(input.slice(m[0].length))}`
  }

  return { text, labelValue, url, endsBeforePerson, leadingPerson }
}
