'use server'

import { Account, Operation } from '@/types'
import { createSupabaseClient } from '@/lib/supabase/createServerClient'
import { getSmartRate } from '@/services/rates'
import { createAccountSchema, updateAccountSchema, getFirstError, CREDIT_LIMIT_REQUIRED } from '@/lib/validation'
import { planCardSave } from '@/lib/dual-card-form'

const ACCOUNT_SELECT_QUERY = `
  *,
  institution:institutions (
    id, name, logo_url, brand_color_primary, brand_color_secondary,
    card_pattern, text_theme, exchange_rate_adjustment
  )
`;

// =========================================================
// 1. GET ALL - Con Metadatos de Diseño
// =========================================================
export async function getAccounts() {
  const supabase = await createSupabaseClient()

  try {
    const { data, error } = await supabase
      .from('accounts')
      .select(ACCOUNT_SELECT_QUERY)
      .eq('is_active', true)
      .order('created_at', { ascending: true })

    if (error) {
      console.error('Error al traer cuentas:', error);
      throw new Error(error.message); // 💡 DEBE SER THROW
    }
    return JSON.parse(JSON.stringify(data)) as Account[]

  } catch (error) {
    console.error('Error de red/Supabase:', error);
    throw error; // 💡 ESTO ES VITAL: Le dice a TanStack que la petición falló, para que conserve la caché
  }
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
export async function createAccount(input: any) {
  const parsed = createAccountSchema.safeParse(input)
  if (!parsed.success) return { success: false, error: getFirstError(parsed.error) }

  const valid = parsed.data
  const supabase = await createSupabaseClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { success: false, error: 'Usuario no autenticado' }

  // A card with a dollar balance (doc 09 C2): create_credit_card creates both sides and links
  // them in one call, deriving the opening debts in Postgres. It does not take the card's style,
  // which is not money, so the style is saved right after.
  if (valid.type === 'credit_card' && valid.dollar_side?.mode === 'create') {
    const usdRate = valid.usd_rate ?? (await getSmartRate(valid.institution_id || '', Operation.SELL))?.rate
    if (!usdRate) return { success: false, error: 'No hay tasa de cambio para calcular el disponible. Intenta más tarde.' }
    const { data: cardId, error: createError } = await supabase.rpc('create_credit_card', {
      p: {
        name: valid.name,
        institution_id: valid.institution_id ?? null,
        currency: valid.currency,
        credit_limit: valid.credit_limit ?? null,
        available: valid.available_balance ?? null,
        dual: true,
        debt_secondary: valid.debt_secondary ?? 0,
        usd_rate: usdRate,
        last_4_digits: valid.last_4_digits || null,
        network: valid.network ?? null,
        cutoff_day: valid.cutoff_day ?? null,
        payoff_day: valid.payoff_day ?? null,
      },
    })
    if (createError) return { success: false, error: createError.message }
    const { data, error: styleError } = await supabase
      .from('accounts')
      .update({
        color: valid.color || '#0f172a',
        color_secondary: valid.color_secondary ?? null,
        expiry_date: valid.expiry_date || null,
        custom_pattern: valid.custom_pattern || 'curve',
        custom_text_theme: valid.custom_text_theme || 'light',
        ...(valid.card_base !== undefined && { card_base: valid.card_base }),
        ...(valid.card_shape_intensity !== undefined && { card_shape_intensity: valid.card_shape_intensity }),
        ...(valid.card_finish !== undefined && { card_finish: valid.card_finish }),
      })
      .eq('id', cardId as string)
      .select(ACCOUNT_SELECT_QUERY)
      .single()
    if (styleError) return { success: false, error: styleError.message }
    return { success: true, data: JSON.parse(JSON.stringify(data)) }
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
    custom_pattern: valid.custom_pattern || 'geometric',
    custom_text_theme: valid.custom_text_theme || 'light',
    is_active: valid.is_active
  })
  .select(ACCOUNT_SELECT_QUERY)
  .single()

  if (error) return { success: false, error: error.message }

  return { success: true, data: JSON.parse(JSON.stringify(data)) }
}

// =========================================================
// 4. UPDATE - Incluye personalización (Color, Pattern, Theme)
// =========================================================
export async function updateAccount(accountId: string, input: any) {
  const parsed = updateAccountSchema.safeParse(input)
  if (!parsed.success) return { success: false, error: getFirstError(parsed.error) }

  const supabase = await createSupabaseClient()
  const { current_balance, available_balance, dollar_side, debt_secondary, usd_rate, ...fields } = parsed.data

  // The limit rule depends on the stored account (type and limit may come from either side).
  const { data: stored, error: storedError } = await supabase
    .from('accounts')
    .select('type, credit_limit, current_balance, linked_card_id, institution_id')
    .eq('id', accountId)
    .single()
  if (storedError) return { success: false, error: storedError.message }
  const isCard = (fields.type ?? stored.type) === 'credit_card'
  // Dual-currency card (docs/arquitectura/09): the secondary side shares the primary's limit.
  const isSecondary = Boolean(stored.linked_card_id)
  const { count: secondaries } = await supabase
    .from('accounts')
    .select('id', { count: 'exact', head: true })
    .eq('linked_card_id', accountId)
  const isDualPrimary = (secondaries ?? 0) > 0
  if (isCard && !isSecondary && !(fields.credit_limit ?? stored.credit_limit)) {
    return { success: false, error: CREDIT_LIMIT_REQUIRED }
  }
  if (isSecondary) delete fields.credit_limit
  // Both sides of a dual card must keep different currencies (validate_card_link).
  if (isDualPrimary) delete fields.currency

  // updated_at is set by the DB trigger.
  if (Object.keys(fields).length > 0) {
    const { error } = await supabase.from('accounts').update(fields).eq('id', accountId)
    if (error) return { success: false, error: error.message }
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
    const rate = async () =>
      usd_rate ?? (await getSmartRate(stored.institution_id || '', Operation.SELL))?.rate ?? null

    for (const step of steps) {
      if (step === 'create_secondary') {
        const { data: card } = await supabase
          .from('accounts')
          .select('user_id, name, currency, institution_id, last_4_digits, network, cutoff_day, payoff_day')
          .eq('id', accountId)
          .single()
        if (!card) return { success: false, error: 'Tarjeta no encontrada' }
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
          linked_card_id: accountId,
        })
        if (error) return { success: false, error: error.message }
      } else if (step === 'link_secondary' && dollar_side?.mode === 'link') {
        const { error } = await supabase.rpc('link_credit_cards', { p_primary: accountId, p_secondary: dollar_side.account_id })
        if (error) return { success: false, error: error.message }
      } else if (step === 'set_card_balances') {
        const usdRate = await rate()
        if (!usdRate) return { success: false, error: 'No hay tasa de cambio para calcular el disponible. Intenta más tarde.' }
        const { error } = await supabase.rpc('set_card_balances', {
          p_card_id: accountId,
          p_available: available_balance as number,
          // A side created in this save already holds its debt.
          p_debt_secondary: dollar_side?.mode === 'create' ? null : debt_secondary ?? null,
          p_usd_rate: usdRate,
        })
        if (error) return { success: false, error: error.message }
        adjusted = true
      } else if (step === 'set_secondary_balance') {
        const { data: side } = await supabase.from('accounts').select('id').eq('linked_card_id', accountId).single()
        if (!side) return { success: false, error: 'No se encontró la parte en dólares' }
        const { data: adjustmentId, error } = await supabase.rpc('set_account_balance', {
          p_account_id: side.id,
          p_target: -(debt_secondary as number),
        })
        if (error) return { success: false, error: error.message }
        adjusted = adjusted || adjustmentId !== null
      } else if (step === 'set_available') {
        const { data: adjustmentId, error } = await supabase.rpc('set_account_available', {
          p_account_id: accountId,
          p_available: available_balance as number,
        })
        if (error) return { success: false, error: error.message }
        adjusted = adjustmentId !== null
      }
    }
  } else if (!isSecondary && current_balance !== undefined) {
    const { data: adjustmentId, error: adjustError } = await supabase.rpc('set_account_balance', {
      p_account_id: accountId,
      p_target: current_balance,
    })
    if (adjustError) return { success: false, error: adjustError.message }
    adjusted = adjustmentId !== null
  }

  const { data, error: readError } = await supabase
    .from('accounts')
    .select(ACCOUNT_SELECT_QUERY)
    .eq('id', accountId)
    .single()
  if (readError) return { success: false, error: readError.message }

  return { success: true, adjusted, data: JSON.parse(JSON.stringify(data)) }
}

// =========================================================
// 5. ARCHIVE - Soft Delete
// =========================================================
export async function archiveAccount(accountId: string) {
  const supabase = await createSupabaseClient()

  try {
    const { data, error } = await supabase
      .from('accounts')
      .update({ is_active: false })
      .eq('id', accountId)
      .select('id') // 💡 MEJORA: Al menos devolvemos el ID para saber qué se borró
      .single()

    if (error) throw error

    return { success: true, data }
  } catch (error: any) {
    return { success: false, error: error.message }
  }
}

// =========================================================
// 6. CALCULATOR - Normalizador de Capital
// =========================================================
export async function calculateNormalizedTotal(accounts: any[]) {
  const dopTotal = accounts
    .filter(a => a.currency === 'DOP')
    .reduce((sum, a) => sum + (a.current_balance || 0), 0)

  const usdAccounts = accounts.filter(a => a.currency === 'USD')
  if (usdAccounts.length === 0) return dopTotal

  const rates = await Promise.all(
    usdAccounts.map(a =>
      getSmartRate(a.institution?.id || a.institution_id, Operation.BUY)
        .then(r => ({ balance: a.current_balance || 0, rate: r?.rate ?? 58.00 }))
    )
  )

  const usdTotal = rates.reduce((sum, r) => sum + r.balance * r.rate, 0)
  return dopTotal + usdTotal
}