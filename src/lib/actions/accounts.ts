'use server'

import { Account, Operation } from '@/types'
import { createSupabaseClient } from '@/lib/supabase/createServerClient'
import { getSmartRate } from '@/services/rates'
import { createAccountSchema, updateAccountSchema, getFirstError, CREDIT_LIMIT_REQUIRED } from '@/lib/validation'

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
  const { current_balance, available_balance, ...fields } = parsed.data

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

  // updated_at is set by the DB trigger.
  if (Object.keys(fields).length > 0) {
    const { error } = await supabase.from('accounts').update(fields).eq('id', accountId)
    if (error) return { success: false, error: error.message }
  }

  // A changed balance is recorded as an adjustment movement; a no-op if unchanged. Cards are
  // set by their available balance (the DB derives the debt from the limit saved above).
  // Dual cards: the available amount covers both currencies, so the DB needs the USD debt (kept
  // as is here) and a rate to derive the peso debt. The secondary side's balance is edited
  // from the card itself (T4), not from this form.
  let adjusted = false
  if (isCard && isDualPrimary && available_balance !== undefined) {
    const rateInfo = await getSmartRate(stored.institution_id || '', Operation.SELL)
    const { error: cardError } = await supabase.rpc('set_card_balances', {
      p_card_id: accountId,
      p_available: available_balance,
      p_debt_secondary: null,
      p_usd_rate: rateInfo?.rate ?? null,
    })
    if (cardError) return { success: false, error: cardError.message }
    const { data: after } = await supabase.from('accounts').select('current_balance').eq('id', accountId).single()
    adjusted = Number(after?.current_balance) !== Number(stored.current_balance)
  } else if (!isSecondary) {
    const balanceChange =
      isCard && available_balance !== undefined
        ? supabase.rpc('set_account_available', { p_account_id: accountId, p_available: available_balance })
        : current_balance !== undefined
          ? supabase.rpc('set_account_balance', { p_account_id: accountId, p_target: current_balance })
          : null
    if (balanceChange) {
      const { data: adjustmentId, error: adjustError } = await balanceChange
      if (adjustError) return { success: false, error: adjustError.message }
      adjusted = adjustmentId !== null
    }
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