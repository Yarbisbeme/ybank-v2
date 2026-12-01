import { describe, expect, it } from 'vitest'
import fc from 'fast-check'
import { isValidDate, parseDate, parseTime } from './dates'

describe('parseDate', () => {
  it('reads the declared format, so day and month are never swapped', () => {
    expect(parseDate('02/03/2026', 'DD/MM/YYYY')).toBe('2026-03-02')
    expect(parseDate('02/03/2026', 'MM/DD/YYYY')).toBe('2026-02-03')
    expect(parseDate('Fecha: 25-11-26', 'DD/MM/YYYY')).toBe('2026-11-25')
    expect(parseDate('2026-11-25T10:00', 'YYYY-MM-DD')).toBe('2026-11-25')
  })

  it.each([
    ['25 nov. 2026', '2026-11-25'],
    ['25 de noviembre de 2026', '2026-11-25'],
    ['1-ENE-2027', '2027-01-01'],
    ['3 sept 2026', '2026-09-03'],
    ['9 de diciembre 2026', '2026-12-09'],
  ])('Spanish month names: %s', (text, iso) => {
    expect(parseDate(text, 'D MMM YYYY')).toBe(iso)
  })

  it('rejects dates that do not exist or do not match', () => {
    expect(parseDate('31/02/2026', 'DD/MM/YYYY')).toBeNull()
    expect(parseDate('29/02/2027', 'DD/MM/YYYY')).toBeNull()
    expect(parseDate('29/02/2028', 'DD/MM/YYYY')).toBe('2028-02-29')
    expect(parseDate('13/13/2026', 'MM/DD/YYYY')).toBeNull()
    expect(parseDate('25 foo 2026', 'D MMM YYYY')).toBeNull()
    expect(parseDate('sin fecha', 'DD/MM/YYYY')).toBeNull()
  })

  it('round-trips every real date in both numeric formats (property)', () => {
    fc.assert(
      fc.property(fc.date({ min: new Date('1995-01-01'), max: new Date('2099-12-31'), noInvalidDate: true }), (d) => {
        const y = d.getUTCFullYear()
        const m = d.getUTCMonth() + 1
        const day = d.getUTCDate()
        const iso = `${y}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`
        expect(parseDate(`${day}/${m}/${y}`, 'DD/MM/YYYY')).toBe(iso)
        expect(parseDate(`${m}/${day}/${y}`, 'MM/DD/YYYY')).toBe(iso)
        expect(isValidDate(y, m, day)).toBe(true)
      }),
    )
  })
})

describe('parseTime', () => {
  it.each([
    ['14:05', '14:05'],
    ['2:05 PM', '14:05'],
    ['12:30 a.m.', '00:30'],
    ['12:30 p.m.', '12:30'],
    ['Hora: 09:07:33', '09:07'],
  ])('%s -> %s', (text, hhmm) => expect(parseTime(text)).toBe(hhmm))

  it('rejects impossible times', () => {
    expect(parseTime('25:00')).toBeNull()
    // A 24 h hour with "pm" is unambiguous (Banreservas writes "18:04 PM"); with "am" it is not.
    expect(parseTime('18:04 PM')).toBe('18:04')
    expect(parseTime('13:00 am')).toBeNull()
    expect(parseTime('sin hora')).toBeNull()
  })
})
