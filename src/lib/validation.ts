import { z } from 'zod'
import { LOCALES } from '@/shared/i18n/locales'

export function getFirstError(error: z.ZodError): string {
  return error.issues[0]?.message ?? 'Dato inválido'
}

export const signUpSchema = z.object({
  email: z.string().email('Email inválido'),
  password: z.string().min(6, 'La contraseña debe tener al menos 6 caracteres'),
  fullName: z.string().min(1, 'El nombre es requerido').max(100),
})

export const loginSchema = z.object({
  email: z.string().email('Email inválido'),
  password: z.string().min(1, 'La contraseña es requerida'),
})

// Card style values stored in the DB (English; Spanish labels live in the UI).
// Single source for the UI pickers; mirrored by CHECK constraints in
// supabase/migrations/20261127100600_accounts_card_style.sql.
export const CARD_BASES = ['flat', 'gradient', 'textured'] as const
export const CARD_FINISHES = ['matte', 'metal', 'holo'] as const
export const CARD_NETWORKS = ['visa', 'mastercard'] as const
export const CARD_SHAPE_INTENSITIES = [0, 1, 2] as const
export type CardBaseValue = (typeof CARD_BASES)[number]
export type CardFinishValue = (typeof CARD_FINISHES)[number]
export type CardNetworkValue = (typeof CARD_NETWORKS)[number]
export type CardShapeIntensityValue = (typeof CARD_SHAPE_INTENSITIES)[number]

const accountFieldsSchema = z.object({
  name: z.string().min(1, 'El nombre es requerido').max(50),
  institution_id: z.string().uuid().nullable().optional(),
  type: z.enum(['checking', 'savings', 'credit_card', 'investment', 'cash']),
  currency: z.enum(['DOP', 'USD']),
  initial_balance: z.number().finite(),
  last_4_digits: z.string().regex(/^\d{0,4}$/, 'Deben ser 0-4 dígitos').optional(),
  credit_limit: z.number().positive('El límite debe ser mayor que 0').finite().optional(),
  // Credit cards: what is left of the limit. The DB derives the debt (available - limit).
  available_balance: z.number().finite().optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Color HEX inválido').optional(),
  color_secondary: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Color HEX inválido').nullable().optional(),
  custom_pattern: z.enum(['solid', 'waves', 'geometric', 'mesh', 'lines', 'dots', 'curve']).optional(),
  custom_text_theme: z.enum(['light', 'dark']).optional(),
  card_base: z.enum(CARD_BASES).optional(),
  card_shape_intensity: z.number().int().min(0).max(2).optional(),
  card_finish: z.enum(CARD_FINISHES).optional(),
  network: z.enum(CARD_NETWORKS).nullable().optional(),
  expiry_date: z.string().optional(),
  cutoff_day: z.coerce.number().int().min(1).max(31).optional(),
  // Payment due day (doc 09 §8): with the cutoff day it gives the card's "Próximo pago".
  payoff_day: z.coerce.number().int().min(1).max(31).optional(),
  is_active: z.boolean(),
  include_in_net_worth: z.boolean().optional(),
  // Dual-currency cards (doc 09 §3.1, T4d). Not account columns: they tell the server which
  // DB functions to call. dollar_side adds the other-currency side to a card (a new one, or a
  // separate card the person already had, editing only); debt_secondary is what is owed on it.
  dollar_side: z
    .discriminatedUnion('mode', [
      z.object({ mode: z.literal('create') }),
      z.object({ mode: z.literal('link'), account_id: z.string().uuid('Tarjeta inválida') }),
    ])
    .optional(),
  debt_secondary: z.number().nonnegative('La deuda no puede ser negativa').finite().optional(),
  // The rate shown to the person (DOP per USD); the server uses it so what was shown is applied.
  usd_rate: z.number().positive().finite().optional(),
})

export const CREDIT_LIMIT_REQUIRED = 'El límite de crédito es obligatorio para tarjetas de crédito'

// A credit card without a limit cannot show what is left, so the limit is required.
export const createAccountSchema = accountFieldsSchema.superRefine((v, ctx) => {
  if (v.type === 'credit_card' && !v.credit_limit) {
    ctx.addIssue({ code: 'custom', path: ['credit_limit'], message: CREDIT_LIMIT_REQUIRED })
  }
})

// Balances are not account fields once the account exists: the initial balance is fixed and
// the current balance is changed through set_account_balance() (an "Ajuste de saldo").
// The limit rule needs the stored account, so updateAccount checks it.
export const updateAccountSchema = accountFieldsSchema
  .omit({ initial_balance: true })
  .partial()
  .extend({ current_balance: z.number().finite().optional() })

export const transactionItemSchema = z.object({
  name: z.string().optional(),
  unit_price: z.coerce.number().finite().nonnegative(),
  quantity: z.coerce.number().int().positive().optional(),
  category_id: z.string().uuid().nullable().optional(),
})

// Create or edit (with id). save_transaction() replaces the whole movement, so an edit
// carries the same fields as a creation. For transfers, amount is what was sent before tax.
export const saveTransactionSchema = z.object({
  id: z.string().uuid().optional(),
  type: z.enum(['income', 'expense', 'transfer', 'payment']),
  // What leaves the source account. Optional only when destinationAmount says what must arrive.
  amount: z.coerce.number().positive('El monto debe ser positivo').finite().optional(),
  // Transfers only: what must ARRIVE (e.g. US$ 140 of a card's dollar balance paid from pesos).
  // The server derives what leaves at the rate (doc 09 P3, T4b).
  destinationAmount: z.coerce.number().positive('El monto debe ser positivo').finite().optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}/, 'Fecha inválida (YYYY-MM-DD)'),
  note: z.string().max(500).optional(),
  accountId: z.string().uuid('Cuenta inválida'),
  categoryId: z.string().uuid().nullable().optional(),
  destinationAccountId: z.string().uuid().nullable().optional(),
  // Cross-currency transfers: the rate on the bank's receipt (DOP per USD) when the user corrects
  // the one the app proposes (doc 09 §8).
  exchangeRate: z.coerce.number().positive('La tasa debe ser mayor que 0').finite().optional(),
  paymentMethod: z.enum(['cash', 'card', 'transfer', 'mobile_pay', 'check', 'direct_debit', 'other']).optional(),
  tagIds: z.array(z.string().uuid()).optional(),
  items: z.array(transactionItemSchema).optional(),
}).superRefine((v, ctx) => {
  if (v.amount === undefined && v.destinationAmount === undefined) {
    ctx.addIssue({ code: 'custom', path: ['amount'], message: 'El monto debe ser positivo' })
  }
  if (v.destinationAmount !== undefined && !v.destinationAccountId) {
    ctx.addIssue({ code: 'custom', path: ['destinationAccountId'], message: 'Elige la cuenta destino' })
  }
})

// "Registrar corte" (doc 09 §4.2): figures from the bank's statement for the last cutoff.
// Every figure is optional; what is left out keeps its recorded or computed value.
const statementFigure = z.coerce.number().nonnegative('El monto no puede ser negativo').finite().optional()
export const recordCardStatementSchema = z
  .object({
    cardId: z.string().uuid('Tarjeta inválida'),
    minimumPrimary: statementFigure,
    minimumSecondary: statementFigure,
    statementPrimary: statementFigure,
    statementSecondary: statementFigure,
  })
  .refine(
    (v) => [v.minimumPrimary, v.minimumSecondary, v.statementPrimary, v.statementSecondary].some((x) => x !== undefined),
    { message: 'Anota al menos un monto del estado de cuenta' },
  )

// Ajustes → profile fields. Everything optional: each tab saves only what it shows. An emptied
// optional text is stored as NULL, not as a blank.
const optionalText = (max: number) =>
  z
    .string()
    .max(max)
    .transform((s) => s.trim() || null)
    .nullable()
    .optional()
export const profileUpdateSchema = z.object({
  full_name: z.string().trim().min(1, 'El nombre completo no puede estar vacío.').max(100).optional(),
  avatar_url: z.string().url().nullable().optional(),
  phone: optionalText(30),
  bio: optionalText(280),
  currency_preference: z.enum(['DOP', 'USD']).optional(),
  // The column takes light | dark | system (#99); the screen calls "system" "auto".
  theme_preference: z
    .enum(['light', 'dark', 'system', 'auto'])
    .transform((v) => (v === 'auto' ? 'system' : v))
    .optional(),
  language: z.enum(LOCALES).optional(),
  monthly_savings_goal: z.coerce
    .number({ message: 'Ingresa un monto válido para tu meta.' })
    .finite('Ingresa un monto válido para tu meta.')
    .nonnegative('Ingresa un monto válido para tu meta.')
    .optional(),
  primary_account_id: z.string().uuid().nullable().optional(),
  tour_completed: z.boolean().optional(),
})

export const completeOnboardingSchema = z.object({
  fullName: z.string().min(1, 'El nombre es requerido').max(100),
  // Email sign-ups skip the password step and the form sends ''. Treat it as "not provided".
  password: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.string().min(6, 'La contraseña debe tener al menos 6 caracteres').optional(),
  ),
  currency: z.enum(['DOP', 'USD']),
  // The main account is created together with the profile (complete_onboarding).
  accountName: z.string().trim().min(1, 'El nombre de la cuenta es requerido').max(50),
  institutionId: z.string().uuid('Selecciona una institución financiera'),
  initialBalance: z.coerce.number().finite('Monto inválido').default(0),
})
