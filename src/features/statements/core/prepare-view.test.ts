import { describe, expect, it } from 'vitest'
import { filterSelectOptions } from '@/components/molecules/search-select'
import {
  DIRECT_PDF_BANK_CODES,
  buildAccountSwitchOptions,
  formatSourceLabel,
  supportsDirectPdf,
  type AccountSwitchSource,
} from './prepare-view'

describe('DIRECT_PDF_BANK_CODES & supportsDirectPdf', () => {
  it('supports the 5 direct PDF banks by bankCode regardless of casing or whitespace', () => {
    expect(DIRECT_PDF_BANK_CODES).toEqual(['apap', 'bhd', 'lafise', 'qik', 'scotiabank'])
    for (const code of DIRECT_PDF_BANK_CODES) {
      expect(supportsDirectPdf(code)).toBe(true)
      expect(supportsDirectPdf(` ${code.toUpperCase()} `)).toBe(true)
    }
  })

  it('returns false for banks without a direct PDF reader', () => {
    expect(supportsDirectPdf('popular', 'Banco Popular')).toBe(false)
    expect(supportsDirectPdf('banreservas', 'Banreservas')).toBe(false)
    expect(supportsDirectPdf('banesco', 'Banesco')).toBe(false)
  })

  it('falls back to normalized bankName only when bankCode is absent', () => {
    expect(supportsDirectPdf(null, 'Asociación Popular (APAP)')).toBe(true)
    expect(supportsDirectPdf(undefined, 'Banco BHD')).toBe(true)
    expect(supportsDirectPdf('', 'Banco Lafise')).toBe(true)
    expect(supportsDirectPdf(null, 'Qik Banco Digital')).toBe(true)
    expect(supportsDirectPdf(null, 'Scotiabank')).toBe(true)

    expect(supportsDirectPdf(null, 'Banco Popular')).toBe(false)
    expect(supportsDirectPdf('popular', 'Banco BHD')).toBe(false)
  })
})

describe('formatSourceLabel', () => {
  it('maps pdf, csv, and spreadsheet formats cleanly', () => {
    expect(formatSourceLabel('pdf')).toBe('PDF')
    expect(formatSourceLabel('PDF')).toBe('PDF')
    expect(formatSourceLabel('csv')).toBe('CSV')
    expect(formatSourceLabel('xlsx')).toBe('Excel')
    expect(formatSourceLabel('xls')).toBe('Excel')
    expect(formatSourceLabel('spreadsheet')).toBe('Excel')
  })
})

describe('buildAccountSwitchOptions', () => {
  const tenAccounts: AccountSwitchSource[] = [
    { id: '1', name: 'Nómina BHD', bankName: 'Banco BHD', last4: '4821', currency: 'DOP', type: 'savings', color: '#007a33' },
    { id: '2', name: 'Ahorros APAP', bankName: 'Asociación Popular (APAP)', last4: '3094', currency: 'DOP', type: 'savings', color: '#ffcc00' },
    { id: '3', name: 'Visa Black LAFISE', bankName: 'Banco Lafise', last4: '9102', currency: 'USD', type: 'credit_card', color: '#002a54' },
    { id: '4', name: 'Tarjeta Qik', bankName: 'Qik Banco Digital', last4: '5518', currency: 'DOP', type: 'credit_card', color: '#00ffcc' },
    { id: '5', name: 'Cuenta Scotiabank', bankName: 'Scotiabank', last4: '7731', currency: 'DOP', type: 'checking', color: '#ed1c24' },
    { id: '6', name: 'Cuenta Popular', bankName: 'Banco Popular', last4: '6120', currency: 'DOP', type: 'savings', color: '#0047cc' },
    { id: '7', name: 'Ahorro Banreservas', bankName: 'Banreservas', last4: '1184', currency: 'DOP', type: 'savings', color: '#005b96' },
    { id: '8', name: 'Dólares Banesco', bankName: 'Banesco', last4: '8840', currency: 'USD', type: 'checking', color: '#73be43' },
    { id: '9', name: 'Visa Santa Cruz', bankName: 'Banco Santa Cruz', last4: '4409', currency: 'DOP', type: 'credit_card', color: '#003366' },
    { id: '10', name: 'Cuenta Promerica', bankName: 'Banco Promerica', last4: '2317', currency: 'DOP', type: 'savings', color: '#004a52' },
  ]

  it('builds searchable options across 10 accounts by name, bank, last4, and currency', () => {
    const options = buildAccountSwitchOptions(tenAccounts)
    expect(options).toHaveLength(10)

    expect(filterSelectOptions(options, '3094').map((o) => o.id)).toEqual(['2'])
    expect(filterSelectOptions(options, 'usd').map((o) => o.id)).toEqual(['3', '8'])
    expect(filterSelectOptions(options, 'promerica').map((o) => o.id)).toEqual(['10'])
    expect(filterSelectOptions(options, 'nomina').map((o) => o.id)).toEqual(['1'])
  })
})
