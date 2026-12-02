'use server'

import { Account } from '@/types'
import { createSupabaseClient } from '@/lib/supabase/createServerClient'
import { createAccountSchema, updateAccountSchema } from '@/lib/validation'
import { planCardSave } from '@/lib/dual-card-form'
import { ACCOUNT_SELECT_QUERY, fetchAccounts } from '@/lib/queries/reads'
import { failure } from '@/i18n/action-errors'
import { dbErrorRef, errorRef, zodErrorRef } from '@/shared/i18n/errors'



// =========================================================
// 1. GET ALL - Con Metadatos de Diseño
// =========================================================
export async function getAccounts() {
  return fetchAccounts(await createSupabaseClient())
}

// =========================================================
// 2. GET BY ID - Con Metadatos de Diseño
// =========================================================
export async function getAccountById(id: string) {
  const supabase = await createSupabaseClient()

  const { data, error } = await supabase
    .from('accounts')
    .select(ACCOUNT_SELECT_QUERY)
    .eq('id', id)
    .single()

  if (error) return null
  return JSON.parse(JSON.stringify(data)) as Account
}

// =========================================================
// 3. CREATE - Crear nueva cuenta
// =========================================================
export async function createAccount(input: unknown) {
  const parsed = createAccountSchema.safeParse(input)
  if (!parsed.success) return failure(zodErrorRef(parsed.error))

  const valid = parsed.data
  const supabase = await createSupabaseClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return failure(errorRef('db.not_authenticated'))

  // A card with a dollar balance (doc 09 C2): create_credit_card creates both sides and links
  // them in one call, deriving the opening debts in Postgres. It does not take the card's style,
  // which is not money, so the style is saved right after.
  if (valid.type === 'credit_card' && valid.dollar_side?.mode === 'create') {
    const { data: cardId, error: createError } = await supabase.rpc('create_credit_card', {
      p: {
        name: valid.name,
        institution_id: valid.institution_id ?? null,
        currency: valid.currency,
        credit_limit: valid.credit_limit ?? null,
        available: valid.available_balance ?? null,
        dual: true,
        debt_secondary: valid.debt_secondary ?? 0,
        // Without a rate from the form, Postgres uses the bank's (bank_rate).
        usd_rate: valid.usd_rate ?? null,
        last_4_digits: valid.last_4_digits || null,
        network: valid.network ?? null,
        cutoff_day: valid.cutoff_day ?? null,
        payoff_day: valid.payoff_day ?? null,
      },
    })
    if (createError) return failure(dbErrorRef(createError))
    if (valid.include_in_net_worth === false) {
      const { error: secondaryNetWorthError } = await supabase
        .from('accounts')
        .update({ include_in_net_worth: false })
        .eq('linked_card_id', cardId as string)
      if (secondaryNetWorthError) return failure(dbErrorRef(secondaryNetWorthError))
    }
    const { data, error: styleError } = await supabase
      .from('accounts')
      .update({
        color: valid.color || '#0f172a',
        color_secondary: valid.color_secondary ?? null,
        expiry_date: valid.expiry_date || null,
        custom_pattern: valid.custom_pattern || 'curve',
        custom_text_theme: valid.custom_text_theme || 'light',
        include_in_net_worth: valid.include_in_net_worth ?? true,
        ...(valid.card_base !== undefined && { card_base: valid.card_base }),
        ...(valid.card_shape_intensity !== undefined && { card_shape_intensity: valid.card_shape_intensity }),
        ...(valid.card_finish !== undefined && { card_finish: valid.card_finish }),
      })
      .eq('id', cardId as string)
      .select(ACCOUNT_SELECT_QUERY)
      .single()
    if (styleError) return failure(dbErrorRef(styleError))
    return { success: true as const, data: JSON.parse(JSON.stringify(data)) }
  }

  // Cards are entered by what is left: the opening debt is available - limit (e.g. 185 - 200 = -15).
  const openingBalance =
    valid.type === 'credit_card' && valid.available_balance !== undefined && valid.credit_limit
      ? valid.available_balance - valid.credit_limit
      : valid.initial_balance

  const { data, error } = await supabase.from('accounts').insert({
    user_id: user.id,
    name: valid.name,
    institution_id: valid.institution_id,
    type: valid.type,
    currency: valid.currency,
    initial_balance: openingBalance,
    current_balance: openingBalance,
    last_4_digits: valid.last_4_digits || null,
    credit_limit: valid.credit_limit || null,
    cutoff_day: valid.cutoff_day || null,
    payoff_day: valid.payoff_day || null,
    expiry_date: valid.expiry_date || null,
    color: valid.color || '#0f172a',
    color_secondary: valid.color_secondary ?? null,
    network: valid.network ?? null,
    // Omitted when not sent so the DB defaults apply (textured / 1 / matte).
    ...(valid.card_base !== undefined && { card_base: valid.card_base }),
    ...(valid.card_shape_intensity !== undefined && { card_shape_intensity: valid.card_shape_intensity }),
    ...(valid.card_finish !== undefined && { card_finish: valid.card_finish }),
    custom_pattern: valid.custom_pattern || 'curve',
    custom_text_theme: valid.custom_text_theme || 'light',
    is_active: valid.is_active,
    include_in_net_worth: valid.include_in_net_worth ?? true
  })
  .select(ACCOUNT_SELECT_QUERY)
  .single()

  if (error) return failure(dbErrorRef(error))

  return { success: true as const, data: JSON.parse(JSON.stringify(data)) }
}

// =========================================================
// 4. UPDATE - Incluye personalización (Color, Pattern, Theme)
// =========================================================
export async function updateAccount(accountId: string, input: unknown) {
  const parsed = updateAccountSchema.safeParse(input)
  if (!parsed.success) return failure(zodErrorRef(parsed.error))

  const supabase = await createSupabaseClient()
  const { current_balance, available_balance, dollar_side, debt_secondary, usd_rate, ...fields } = parsed.data

  // The limit rule depends on the stored account (type and limit may come from either side).
  const { data: stored, error: storedError } = await supabase
    .from('accounts')
    .select('type, credit_limit, current_balance, linked_card_id, institution_id, include_in_net_worth')
    .eq('id', accountId)
    .single()
  if (storedError) return failure(dbErrorRef(storedError))
  const isCard = (fields.type ?? stored.type) === 'credit_card'
  // Dual-currency card (docs/arquitectura/09): the secondary side shares the primary's limit.
  const isSecondary = Boolean(stored.linked_card_id)
  const { count: secondaries } = await supabase
    .from('accounts')
    .select('id', { count: 'exact', head: true })
    .eq('linked_card_id', accountId)
  const isDualPrimary = (secondaries ?? 0) > 0
  if (isCard && !isSecondary && !(fields.credit_limit ?? stored.credit_limit)) {
    return failure(errorRef('validation.creditLimitRequired'))
  }
  if (isSecondary) {
    delete fields.credit_limit
    // Secondary side of a dual card inherits its capital inclusion from the primary card.
    delete fields.include_in_net_worth
  }
  // Both sides of a dual card must keep different currencies (validate_card_link).
  if (isDualPrimary) delete fields.currency

  // updated_at is set by the DB trigger.
  if (Object.keys(fields).length > 0) {
    const { error } = await supabase.from('accounts').update(fields).eq('id', accountId)
    if (error) return failure(dbErrorRef(error))
  }

  if (isDualPrimary && fields.include_in_net_worth !== undefined) {
    const { error } = await supabase
      .from('accounts')
      .update({ include_in_net_worth: fields.include_in_net_worth })
      .eq('linked_card_id', accountId)
    if (error) return failure(dbErrorRef(error))
  }

  // Balances change only when the person edited an amount (planCardSave): saving the style of
  // a dual card must not adjust it because today's rate moved. Every change is an "Ajuste de
  // saldo" written by the DB.
  let adjusted = false
  if (isCard && !isSecondary) {
    const steps = planCardSave({
      isDualPrimary,
      addDollar: isDualPrimary ? null : dollar_side?.mode ?? null,
      availableTouched: available_balance !== undefined,
      debtTouched: debt_secondary !== undefined,
    })
    for (const step of steps) {
      if (step === 'create_secondary') {
        const { data: card } = await supabase
          .from('accounts')
          .select('user_id, name, currency, institution_id, last_4_digits, network, cutoff_day, payoff_day, include_in_net_worth')
          .eq('id', accountId)
          .single()
        if (!card) return failure(errorRef('action.cardNotFound'))
        const other = card.currency === 'DOP' ? 'USD' : 'DOP'
        const opening = -(debt_secondary ?? 0)
        // An opening balance, not spending (like any new account); validate_card_link checks the link.
        const { error } = await supabase.from('accounts').insert({
          user_id: card.user_id,
          name: `${card.name} ${other}`,
          type: 'credit_card',
          currency: other,
          institution_id: card.institution_id,
          initial_balance: opening,
          current_balance: opening,
          last_4_digits: card.last_4_digits,
          network: card.network,
          cutoff_day: card.cutoff_day,
          payoff_day: card.payoff_day,
          is_active: true,
          include_in_net_worth: card.include_in_net_worth,
          linked_card_id: accountId,
        })
        if (error) return failure(dbErrorRef(error))
      } else if (step === 'link_secondary' && dollar_side?.mode === 'link') {
        const { error } = await supabase.rpc('link_credit_cards', { p_primary: accountId, p_secondary: dollar_side.account_id })
        if (error) return failure(dbErrorRef(error))
        const inheritedNetWorth = fields.include_in_net_worth ?? stored.include_in_net_worth
        const { error: syncError } = await supabase
          .from('accounts')
          .update({ include_in_net_worth: inheritedNetWorth })
          .eq('id', dollar_side.account_id)
        if (syncError) return failure(dbErrorRef(syncError))
      } else if (step === 'set_card_balances') {
        const { error } = await supabase.rpc('set_card_balances', {
          p_card_id: accountId,
          p_available: available_balance as number,
          // A side created in this save already holds its debt.
          p_debt_secondary: dollar_side?.mode === 'create' ? null : debt_secondary ?? null,
          p_usd_rate: usd_rate ?? undefined,
        })
        if (error) return failure(dbErrorRef(error))
        adjusted = true
      } else if (step === 'set_secondary_balance') {
        const { data: side } = await supabase.from('accounts').select('id').eq('linked_card_id', accountId).single()
        if (!side) return failure(errorRef('action.dollarSideNotFound'))
        const { data: adjustmentId, error } = await supabase.rpc('set_account_balance', {
          p_account_id: side.id,
          p_target: -(debt_secondary as number),
        })
        if (error) return failure(dbErrorRef(error))
        adjusted = adjusted || adjustmentId !== null
      } else if (step === 'set_available') {
        const { data: adjustmentId, error } = await supabase.rpc('set_account_available', {
          p_account_id: accountId,
          p_available: available_balance as number,
        })
        if (error) return failure(dbErrorRef(error))
        adjusted = adjustmentId !== null
      }
    }
  } else if (!isSecondary && current_balance !== undefined) {
    const { data: adjustmentId, error: adjustError } = await supabase.rpc('set_account_balance', {
      p_account_id: accountId,
      p_target: current_balance,
    })
    if (adjustError) return failure(dbErrorRef(adjustError))
    adjusted = adjustmentId !== null
  }

  const { data, error: readError } = await supabase
    .from('accounts')
    .select(ACCOUNT_SELECT_QUERY)
    .eq('id', accountId)
    .single()
  if (readError) return failure(dbErrorRef(readError))

  return { success: true as const, adjusted, data: JSON.parse(JSON.stringify(data)) }
}

// =========================================================
// 5. ARCHIVE - Soft Delete
// =========================================================
// Archive / reactivate / delete go through Postgres (20261201380000): a dual card's dollar side
// follows its card, and deleting is refused when the account has any movement (archive it then).
export async function archiveAccount(accountId: string) {
  const supabase = await createSupabaseClient()
  const { error } = await supabase.rpc('archive_account', { p_account_id: accountId })
  if (error) return failure(dbErrorRef(error))
  return { success: true as const, data: { id: accountId } }
}

export async function reactivateAccount(accountId: string) {
  const supabase = await createSupabaseClient()
  const { error } = await supabase.rpc('reactivate_account', { p_account_id: accountId })
  if (error) return failure(dbErrorRef(error))
  return { success: true as const, data: { id: accountId } }
}

/** Only an account without movements; otherwise ybank.account_has_movements (archive it instead). */
export async function deleteAccount(accountId: string) {
  const supabase = await createSupabaseClient()
  const { error } = await supabase.rpc('delete_account', { p_account_id: accountId })
  if (error) return failure(dbErrorRef(error))
  return { success: true as const, data: { id: accountId } }
}
