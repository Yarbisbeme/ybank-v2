export const DIRECT_PDF_BANK_CODES = [
  'apap',
  'bhd',
  'lafise',
  'qik',
  'scotiabank',
] as const

export type DirectPdfBankCode = (typeof DIRECT_PDF_BANK_CODES)[number]

const DIRECT_PDF_CODE_SET: ReadonlySet<string> = new Set(DIRECT_PDF_BANK_CODES)

const FALLBACK_NAME_MARKERS: readonly string[] = [
  'apap',
  'asociacion popular',
  'bhd',
  'lafise',
  'qik',
  'scotiabank',
]

function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase()
}

/** Whether the account's bank currently has a direct browser PDF reader. */
export function supportsDirectPdf(
  bankCode?: string | null,
  bankName?: string | null,
): boolean {
  const code = bankCode ? normalizeText(bankCode) : ''
  if (code) {
    return DIRECT_PDF_CODE_SET.has(code)
  }
  const name = bankName ? normalizeText(bankName) : ''
  if (!name) return false
  return FALLBACK_NAME_MARKERS.some((marker) => name.includes(marker))
}

/** Human-readable format label for imported statement history rows. */
export function formatSourceLabel(sourceFormat: string): 'PDF' | 'Excel' | 'CSV' {
  const normalized = normalizeText(sourceFormat)
  if (normalized === 'pdf') return 'PDF'
  if (normalized === 'csv') return 'CSV'
  return 'Excel'
}

export interface AccountSwitchSource {
  id: string
  name: string
  bankName?: string | null
  last4?: string | null
  currency: string
  type: string
  color?: string | null
}

export interface AccountSwitchOption {
  id: string
  label: string
  subLabel?: string
  keywords: string[]
  last4: string | null
  currency: string
  color: string | null
}

/** Builds searchable options for the 10+ account switcher without repeating bank logos. */
export function buildAccountSwitchOptions(
  accounts: readonly AccountSwitchSource[],
): AccountSwitchOption[] {
  return accounts.map((acc) => ({
    id: acc.id,
    label: acc.name,
    subLabel: acc.bankName ?? undefined,
    keywords: [
      acc.last4 ?? '',
      acc.currency,
      acc.type,
      acc.bankName ?? '',
    ].filter(Boolean),
    last4: acc.last4 ?? null,
    currency: acc.currency,
    color: acc.color ?? null,
  }))
}
