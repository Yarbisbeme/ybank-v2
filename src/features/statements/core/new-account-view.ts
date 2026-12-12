import type {
  StatementApplyDecisions,
  StatementArchivedMatch,
  StatementNewAccountProposal,
} from './types.ts'

/**
 * Phase D, component 2 (owner 2026-12-09, maqueta estados-fase-d/comp2): a statement of an account
 * that is not in YBank. Postgres proposes it (statement_preview.newAccount) and creates it with its
 * whole history (statement_apply.createAccount), refusing anything that does not end in the
 * statement's closing balance. These helpers only decide what the screen offers and sends.
 * Pure: no React, no Supabase.
 */

export type NewAccountOutcome =
  /** «Crear esta cuenta». */
  | 'create'
  /** An archived account has these digits: «Reactivar e importar», never a duplicate. */
  | 'archived'
  /** A card in pesos and dollars: created by hand for now. */
  | 'dual'
  /** The statement does not bring its closing balance: created by hand. */
  | 'noBalance'
  /** No proposal (an older server): nothing to offer here. */
  | 'none'

export function newAccountOutcome(preview: {
  newAccount?: StatementNewAccountProposal | null
  archivedMatch?: StatementArchivedMatch | null
}): NewAccountOutcome {
  if (preview.archivedMatch) return 'archived'
  const proposal = preview.newAccount
  if (!proposal) return 'none'
  if (proposal.isDualCard) return 'dual'
  if (!proposal.canCreate) return 'noBalance'
  return 'create'
}

export type NewAccountType = 'savings' | 'checking' | 'credit_card'

export interface NewAccountInput {
  name: string
  type: NewAccountType
  /** As typed (it may carry thousands separators); empty when not given. */
  creditLimit: string
  /** «¿Cuánto tienes hoy en el banco?» (a card: what it owes), as typed; empty when not given. */
  currentBalance: string
}

const amountOf = (text: string): number | null => {
  const clean = text.replace(/,/g, '').trim()
  if (clean === '') return null
  const value = Number(clean)
  return Number.isFinite(value) ? value : null
}

/**
 * What statement_apply receives to create the account: every line becomes its history (acceptLines
 * empty), the name typed (or the proposal's), the limit only for a card (typed, else the
 * statement's) and today's balance only when typed (it becomes today's adjustment), together with
 * the day the bank reported it.
 */
export function buildCreateAccountDecisions(input: NewAccountInput, proposal: StatementNewAccountProposal): StatementApplyDecisions {
  const name = input.name.trim() || proposal.name
  const limit = input.type === 'credit_card' ? amountOf(input.creditLimit) ?? amountOf(proposal.creditLimit ?? '') : null
  const today = amountOf(input.currentBalance)
  return {
    acceptLines: [],
    createAccount: { name, type: input.type, ...(limit !== null ? { creditLimit: limit } : {}) },
    ...(today !== null
      ? {
          currentBalance: today,
          ...(proposal.currentBalanceDate ? { currentBalanceDate: proposal.currentBalanceDate } : {}),
        }
      : {}),
  }
}

/** «Crear a mano»: the account form opens with the statement's bank, digits and currency. */
export function createByHandPrefill(
  proposal: StatementNewAccountProposal,
): { institutionId: string; last4: string | null; currency: string } | null {
  if (!proposal.institutionId) return null
  return { institutionId: proposal.institutionId, last4: proposal.last4, currency: proposal.currency }
}
