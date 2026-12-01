import { describe, expect, it } from 'vitest'
import { completeOnboardingSchema, createAccountSchema, CREDIT_LIMIT_REQUIRED, profileUpdateSchema, saveTransactionSchema, updateAccountSchema } from './validation'

const base = {
  fullName: 'Usuario',
  currency: 'DOP',
  accountName: 'Nómina',
  institutionId: '6f1c2d3e-4b5a-4c7d-8e9f-0a1b2c3d4e5f',
  initialBalance: '25000',
}

describe('completeOnboardingSchema', () => {
  // Regression: email sign-ups could never finish onboarding (found in the Phase 0.5 audit).
  it('accepts an empty password from users who signed up with email', () => {
    const r = completeOnboardingSchema.safeParse({ ...base, password: '' })
    expect(r.success).toBe(true)
    expect(r.success && r.data.password).toBeUndefined()
  })

  it('accepts a missing password', () => {
    expect(completeOnboardingSchema.safeParse(base).success).toBe(true)
  })

  it('rejects a password shorter than 6 characters with the key of its message (errors.validation)', () => {
    const r = completeOnboardingSchema.safeParse({ ...base, password: '123' })
    expect(r.success).toBe(false)
    expect(!r.success && r.error.issues[0].message).toBe('passwordMin')
  })

  it('carries the main account and reads the balance typed as text', () => {
    const r = completeOnboardingSchema.safeParse(base)
    expect(r.success && r.data.initialBalance).toBe(25000)
    expect(completeOnboardingSchema.safeParse({ ...base, accountName: '  ' }).success).toBe(false)
    expect(completeOnboardingSchema.safeParse({ ...base, institutionId: '' }).success).toBe(false)
  })
})

describe('createAccountSchema card style', () => {
  const account = { name: 'Nómina', type: 'savings', currency: 'DOP', initial_balance: 0, is_active: true }

  it('accepts the stored (English) card style values', () => {
    const r = createAccountSchema.safeParse({
      ...account, color: '#1f4bff', color_secondary: '#0e0e10',
      card_base: 'gradient', card_shape_intensity: 2, card_finish: 'metal', network: 'visa',
    })
    expect(r.success).toBe(true)
  })

  it('rejects the Spanish UI ids, so the UI must map them before saving', () => {
    expect(createAccountSchema.safeParse({ ...account, card_base: 'degradado' }).success).toBe(false)
    expect(createAccountSchema.safeParse({ ...account, card_finish: 'mate' }).success).toBe(false)
  })

  it('rejects out-of-range intensity and unknown networks', () => {
    expect(createAccountSchema.safeParse({ ...account, card_shape_intensity: 3 }).success).toBe(false)
    expect(createAccountSchema.safeParse({ ...account, network: 'VISA' }).success).toBe(false)
  })

  it('allows clearing the network and the secondary colour', () => {
    expect(createAccountSchema.safeParse({ ...account, network: null, color_secondary: null }).success).toBe(true)
  })

  it('accepts include_in_net_worth on creation and updates', () => {
    const created = createAccountSchema.safeParse({ ...account, type: 'investment', include_in_net_worth: false })
    expect(created.success && created.data.include_in_net_worth).toBe(false)
    const updated = updateAccountSchema.safeParse({ include_in_net_worth: true })
    expect(updated.success && updated.data.include_in_net_worth).toBe(true)
  })
})

describe('credit card limit', () => {
  const card = { name: 'Visa', type: 'credit_card', currency: 'DOP', initial_balance: 0, is_active: true }

  it('requires a positive limit to create a credit card', () => {
    const r = createAccountSchema.safeParse(card)
    expect(r.success).toBe(false)
    expect(r.error?.issues[0]?.message).toBe(CREDIT_LIMIT_REQUIRED)
    expect(createAccountSchema.safeParse({ ...card, credit_limit: 0 }).success).toBe(false)
    expect(createAccountSchema.safeParse({ ...card, credit_limit: 200, available_balance: 185 }).success).toBe(true)
  })

  it('does not ask other account types for a limit', () => {
    expect(createAccountSchema.safeParse({ ...card, type: 'savings' }).success).toBe(true)
  })
})

describe('saveTransactionSchema exchange rate', () => {
  const base = { type: 'transfer', amount: 1000, date: '2026-11-28', accountId: '6f1c2d3e-4b5a-4c7d-8e9f-0a1b2c3d4e5f' }

  it('accepts the rate the user corrects (as typed text too)', () => {
    const r = saveTransactionSchema.safeParse({ ...base, exchangeRate: '60.5' })
    expect(r.success && r.data.exchangeRate).toBe(60.5)
  })

  it('is optional and must be positive', () => {
    expect(saveTransactionSchema.safeParse(base).success).toBe(true)
    expect(saveTransactionSchema.safeParse({ ...base, exchangeRate: 0 }).success).toBe(false)
  })
})

// Card payments (T4b): people choose what must arrive at the card; the server derives what leaves.
describe('saveTransactionSchema destination amount', () => {
  const base = { type: 'transfer', date: '2026-11-28', accountId: '6f1c2d3e-4b5a-4c7d-8e9f-0a1b2c3d4e5f' }
  const card = '7a1c2d3e-4b5a-4c7d-8e9f-0a1b2c3d4e5f'

  it('a transfer may say what arrives instead of what leaves', () => {
    const r = saveTransactionSchema.safeParse({ ...base, destinationAccountId: card, destinationAmount: '140' })
    expect(r.success && r.data.destinationAmount).toBe(140)
  })

  it('one of the two amounts is required', () => {
    expect(saveTransactionSchema.safeParse({ ...base, destinationAccountId: card }).success).toBe(false)
  })

  it('what arrives needs somewhere to arrive', () => {
    expect(saveTransactionSchema.safeParse({ ...base, destinationAmount: 140 }).success).toBe(false)
  })
})

// Ajustes promised to save the goal, phone and bio but the action ignored them (audit spec 24).
describe('profileUpdateSchema', () => {
  it('keeps the monthly goal, phone and bio', () => {
    const r = profileUpdateSchema.safeParse({ monthly_savings_goal: '15000', phone: ' 8095550000 ', bio: 'Hola' })
    expect(r.success && r.data).toMatchObject({ monthly_savings_goal: 15000, phone: '8095550000', bio: 'Hola' })
  })

  it('an emptied phone or bio is removed (null), not saved as blank', () => {
    const r = profileUpdateSchema.safeParse({ phone: '', bio: '   ' })
    expect(r.success && r.data).toMatchObject({ phone: null, bio: null })
  })

  it('a negative or non-numeric goal is rejected', () => {
    expect(profileUpdateSchema.safeParse({ monthly_savings_goal: -5 }).success).toBe(false)
    expect(profileUpdateSchema.safeParse({ monthly_savings_goal: 'abc' }).success).toBe(false)
  })

  it('a blank name is rejected', () => {
    expect(profileUpdateSchema.safeParse({ full_name: '  ' }).success).toBe(false)
  })

  // #99: profiles.language (es|en) and theme_preference (light|dark|system).
  it('the language is one of the app languages', () => {
    const r = profileUpdateSchema.safeParse({ language: 'en' })
    expect(r.success && r.data.language).toBe('en')
    expect(profileUpdateSchema.safeParse({ language: 'fr' }).success).toBe(false)
  })

  it('"auto" (what the screen calls it) is saved as "system" (what the DB accepts)', () => {
    const r = profileUpdateSchema.safeParse({ theme_preference: 'auto' })
    expect(r.success && r.data.theme_preference).toBe('system')
    const dark = profileUpdateSchema.safeParse({ theme_preference: 'dark' })
    expect(dark.success && dark.data.theme_preference).toBe('dark')
  })
})

describe('saveTransactionSchema clientId (offline retries, doc 01 §A.3)', () => {
  const base = { type: 'expense', amount: 100, date: '2026-12-01', accountId: '6f1c2d3e-4b5a-4c7d-8e9f-0a1b2c3d4e5f' }

  it('accepts the id the app generated for a new movement', () => {
    const r = saveTransactionSchema.safeParse({ ...base, clientId: '0b8d2c9e-1f3a-4c5b-9d7e-2a4b6c8d0e1f' })
    expect(r.success && r.data.clientId).toBe('0b8d2c9e-1f3a-4c5b-9d7e-2a4b6c8d0e1f')
  })

  it('is optional and must be a uuid', () => {
    expect(saveTransactionSchema.safeParse(base).success).toBe(true)
    expect(saveTransactionSchema.safeParse({ ...base, clientId: 'abc' }).success).toBe(false)
  })
})
