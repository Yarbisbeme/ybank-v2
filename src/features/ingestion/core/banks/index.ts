import type { BankAdapter } from './adapter.ts'
import { apap } from './apap.ts'
import { bhd } from './bhd.ts'
import { gmailForwarding } from './gmail-forwarding.ts'
import { lafise } from './lafise.ts'
import { qik } from './qik.ts'
import { scotiabank } from './scotiabank.ts'

/**
 * Every adapter the pipeline runs. Each one only sees emails from its own sender domains, and
 * each template is covered by an anonymised fixture in __fixtures__ (golden test).
 * A bank or template not listed here ends as unknown_template and is never recorded.
 */
export const ADAPTERS: readonly BankAdapter[] = [apap, bhd, lafise, qik, scotiabank, gmailForwarding]
