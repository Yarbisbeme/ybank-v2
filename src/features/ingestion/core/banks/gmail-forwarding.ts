import type { BankAdapter } from './adapter.ts'

/**
 * Not a bank: when the user sets up automatic forwarding, Gmail sends a confirmation email
 * (code in the subject) to the YBank address. It is kept as "ignored" with this reason so the
 * app can show the code instead of a review item.
 */
export const GMAIL_FORWARDING_REASON = 'gmail_forwarding_confirmation'

export const gmailForwarding: BankAdapter = {
  bankId: 'gmail',
  senderDomains: ['google.com'],
  identify(email) {
    const fromForwarding = email.fromAddress === 'forwarding-noreply@google.com'
    return fromForwarding && /reenv[ií]o|forwarding/i.test(email.subject) ? { templateId: 'forwarding-confirmation' } : null
  },
  extract() {
    return { kind: 'ignored', reason: GMAIL_FORWARDING_REASON, trace: [{ field: 'reason', rule: 'sender:forwarding-noreply', value: GMAIL_FORWARDING_REASON }] }
  },
}
