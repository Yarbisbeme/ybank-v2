import type { BankAdapter } from './adapter.ts'
import { gmailForwarding } from './gmail-forwarding.ts'

/**
 * Every adapter the pipeline runs, in order. Bank adapters arrive with their anonymised corpus
 * (doc 06 §5, I4); until then every bank email ends as unknown_template and is never recorded.
 */
export const ADAPTERS: readonly BankAdapter[] = [gmailForwarding]
