import { z } from 'zod'
import { LOCALES } from '@/shared/i18n/locales'

// Messages are keys of errors.validation in the catalogs: the Server Action words them in the
// request's language and returns the key for other clients (zodErrorRef, i18n phase 4).

export const signUpSchema = z.object({
  email: z.string().email('email'),
  password: z.string().min(6, 'passwordMin'),
  fullName: z.string().min(1, 'nameRequired').max(100),
})

export const loginSchema = z.object({
  email: z.string().email('email'),
  password: z.string().min(1, 'passwordRequired'),
})

export const passwordResetRequestSchema = z.object({
  email: z.string().trim().email('email'),
})

// Same minimum as sign-up and Supabase's minimum_password_length.
export const newPasswordSchema = z.object({
  password: z.string().min(6, 'passwordMin'),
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
  name: z.string().min(1, 'nameRequired').max(50),
  institution_id: z.string().uuid().nullable().optional(),
  type: z.enum(['checking', 'savings', 'credit_card', 'investment', 'cash']),
  currency: z.enum(['DOP', 'USD']),
  initial_balance: z.number().finite(),
  last_4_digits: z.string().regex(/^\d{0,4}$/, 'last4Digits').optional(),
  credit_limit: z.number().positive('limitPositive').finite().optional(),
  // Credit cards: what is left of the limit. The DB derives the debt (available - limit).
  available_balance: z.number().finite().optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'colorHex').optional(),
  color_secondary: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'colorHex').nullable().optional(),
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
      z.object({ mode: z.literal('link'), account_id: z.string().uuid('cardInvalid') }),
    ])
    .optional(),
  debt_secondary: z.number().nonnegative('debtNonNegative').finite().optional(),
  // The rate shown to the person (DOP per USD); the server uses it so what was shown is applied.
  usd_rate: z.number().positive().finite().optional(),
})

export const CREDIT_LIMIT_REQUIRED = 'creditLimitRequired'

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
  // A new movement's id generated by the app, so an offline retry is not saved twice (doc 01 §A.3).
  clientId: z.string().uuid().optional(),
  type: z.enum(['income', 'expense', 'transfer', 'payment']),
  // What leaves the source account. Optional only when destinationAmount says what must arrive.
  amount: z.coerce.number().positive('amountPositive').finite().optional(),
  // Transfers only: what must ARRIVE (e.g. US$ 140 of a card's dollar balance paid from pesos).
  // The server derives what leaves at the rate (doc 09 P3, T4b).
  destinationAmount: z.coerce.number().positive('amountPositive').finite().optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}/, 'dateInvalid'),
  note: z.string().max(500).optional(),
  accountId: z.string().uuid('accountInvalid'),
  categoryId: z.string().uuid().nullable().optional(),
  destinationAccountId: z.string().uuid().nullable().optional(),
  // Cross-currency transfers: the rate on the bank's receipt (DOP per USD) when the user corrects
  // the one the app proposes (doc 09 §8).
  exchangeRate: z.coerce.number().positive('ratePositive').finite().optional(),
  paymentMethod: z.enum(['cash', 'card', 'transfer', 'mobile_pay', 'check', 'direct_debit', 'other']).optional(),
  tagIds: z.array(z.string().uuid()).optional(),
  items: z.array(transactionItemSchema).optional(),
}).superRefine((v, ctx) => {
  if (v.amount === undefined && v.destinationAmount === undefined) {
    ctx.addIssue({ code: 'custom', path: ['amount'], message: 'amountPositive' })
  }
  if (v.destinationAmount !== undefined && !v.destinationAccountId) {
    ctx.addIssue({ code: 'custom', path: ['destinationAccountId'], message: 'destinationRequired' })
  }
})

// A rule that repeats a movement (docs/propuestas/movimientos-programados.md). save_schedule()
// checks the rest (ownership, dates that never come, the movement itself).
export const saveScheduleSchema = z.object({
  // A rule being changed (Programados → Editar); absent for a new one.
  id: z.string().uuid().optional(),
  clientId: z.string().uuid(),
  type: z.enum(['income', 'expense', 'transfer']),
  amount: z.coerce.number().positive('amountPositive').finite(),
  accountId: z.string().uuid('accountInvalid'),
  destinationAccountId: z.string().uuid().nullable().optional(),
  categoryId: z.string().uuid().nullable().optional(),
  note: z.string().max(200).optional(),
  tagIds: z.array(z.string().uuid()).optional(),
  mode: z.enum(['ask', 'auto']),
  frequency: z.enum(['daily', 'weekly', 'semimonthly', 'monthly']),
  weekdays: z.array(z.number().int().min(1).max(7)).nullable().optional(),
  monthDay: z.number().int().min(1).max(31).nullable().optional(),
  startsOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'dateInvalid'),
  endsOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'dateInvalid').nullable().optional(),
  // A split expense: its parts, each with a category; the amount is their sum (save_schedule checks).
  items: z
    .array(
      z.object({
        name: z.string().max(100),
        categoryId: z.string().uuid('partCategoryRequired'),
        amount: z.coerce.number().positive('amountPositive').finite(),
      }),
    )
    .max(30)
    .optional(),
})

// "Registrar corte" (doc 09 §4.2): figures from the bank's statement for the last cutoff.
// Every figure is optional; what is left out keeps its recorded or computed value.
const statementFigure = z.coerce.number().nonnegative('amountNonNegative').finite().optional()
export const recordCardStatementSchema = z
  .object({
    cardId: z.string().uuid('cardInvalid'),
    minimumPrimary: statementFigure,
    minimumSecondary: statementFigure,
    statementPrimary: statementFigure,
    statementSecondary: statementFigure,
  })
  .refine(
    (v) => [v.minimumPrimary, v.minimumSecondary, v.statementPrimary, v.statementSecondary].some((x) => x !== undefined),
    { message: 'statementFigureRequired' },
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
  full_name: z.string().trim().min(1, 'fullNameEmpty').max(100).optional(),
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
    .number({ message: 'goalInvalid' })
    .finite('goalInvalid')
    .nonnegative('goalInvalid')
    .optional(),
  primary_account_id: z.string().uuid().nullable().optional(),
  tour_completed: z.boolean().optional(),
})

export const completeOnboardingSchema = z.object({
  fullName: z.string().min(1, 'nameRequired').max(100),
  // Email sign-ups skip the password step and the form sends ''. Treat it as "not provided".
  password: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.string().min(6, 'passwordMin').optional(),
  ),
  currency: z.enum(['DOP', 'USD']),
  // The main account is created together with the profile (complete_onboarding).
  accountName: z.string().trim().min(1, 'accountNameRequired').max(50),
  institutionId: z.string().uuid('institutionRequired'),
  initialBalance: z.coerce.number().finite('amountInvalid').default(0),
})
