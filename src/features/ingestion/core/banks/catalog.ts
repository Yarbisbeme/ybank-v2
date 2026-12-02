/**
 * The banks YBank reads and who sends their emails: the one place where a bank's sender domains
 * live. The adapters take their domains from here, and the app shows the list (and the Gmail
 * filter) from here too, so a new bank appears in the setup screen without anyone updating a list.
 * No imports on purpose: the browser can load it without pulling the email parser.
 */

export interface BankSenders {
  /** Adapter id (BankEvent.bankId, institutions.bank_code). */
  id: string
  /** Name shown to the person. */
  name: string
  /** Domains the adapter accepts (a subdomain of one is accepted too). */
  domains: readonly string[]
  /**
   * Subdomains seen in real emails, written out for the Gmail filter so it does not depend on how
   * Gmail matches subdomains.
   */
  knownSubdomains?: readonly string[]
}

export const BANK_SENDERS: readonly BankSenders[] = [
  { id: 'apap', name: 'APAP', domains: ['apap.com.do'], knownSubdomains: ['statements.apap.com.do'] },
  { id: 'banreservas', name: 'Banreservas', domains: ['banreservas.com', 'banreservas.com.do'] },
  { id: 'bhd', name: 'BHD', domains: ['bhd.com.do', 'bhdleon.com.do'] },
  { id: 'lafise', name: 'LAFISE', domains: ['lafise.com.do', 'lafise.com'], knownSubdomains: ['notificaciones.lafise.com'] },
  { id: 'popular', name: 'Banco Popular', domains: ['popularenlinea.com'] },
  { id: 'qik', name: 'Qik', domains: ['qik.do', 'qik.com.do'] },
  { id: 'scotiabank', name: 'Scotiabank', domains: ['scotiabank.com', 'scotiabank.com.do'] },
]

/** The sender domains of a bank in the catalogue (an unknown id is a programming error). */
export function domainsOf(id: string): string[] {
  const bank = BANK_SENDERS.find((b) => b.id === id)
  if (!bank) throw new Error(`bank ${id} is not in BANK_SENDERS`)
  return [...bank.domains]
}

/** Every domain and known subdomain, for a mail filter. */
export function senderDomains(): string[] {
  return [...new Set(BANK_SENDERS.flatMap((b) => [...b.domains, ...(b.knownSubdomains ?? [])]))]
}

/**
 * What to paste in Gmail's filter "From" field: every sender domain joined by OR. Gmail treats
 * "a OR b" in that field as any of them.
 */
export function gmailFilterQuery(): string {
  return senderDomains().join(' OR ')
}
