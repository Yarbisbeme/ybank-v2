import type { Account, Institution } from '@/types';
import type { MoveRowData } from '@/components/organisms';

/**
 * Fictional data for the public landing page. Labelled "Ejemplo" where shown;
 * never real people, banks or amounts. Names come from the catalog (landing.samples) so the
 * example reads naturally in each language.
 */
export type SampleWord =
  | 'bank' | 'payroll' | 'dollarSavings' | 'credit'
  | 'groceries' | 'food' | 'payday' | 'salary' | 'powerBill' | 'utilities';
type Words = (key: SampleWord) => string;

const sampleBank = (w: Words): Institution => ({
  id: 'sample-bank',
  name: w('bank'),
  logo_url: null,
  exchange_rate_adjustment: 0,
  exchange_rate_buy_adjustment: 0,
  created_at: '2026-01-01T00:00:00Z',
  brand_color_primary: '#1f4bff',
});

function sampleAccount(w: Words, fields: Partial<Account> & Pick<Account, 'id' | 'name' | 'color'>): Account {
  const bank = sampleBank(w);
  return {
    user_id: 'sample',
    institution_id: bank.id,
    type: 'savings',
    currency: 'DOP',
    color_secondary: null,
    card_base: 'textured',
    card_shape_intensity: 1,
    card_finish: 'matte',
    network: null,
    // Soft waves: movement without the busy logo pattern.
    custom_pattern: 'curve',
    custom_text_theme: 'light',
    current_balance: 0,
    initial_balance: 0,
    last_4_digits: null,
    is_active: true,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    institution: bank,
    ...fields,
  };
}

/** The hero stack: pesos, dollars and a credit card, each in its own colour. */
export const sampleAccounts = (w: Words): Account[] => [
  sampleAccount(w, {
    id: 'sample-nomina',
    name: w('payroll'),
    color: '#1f4bff',
    current_balance: 48250,
    last_4_digits: '4821',
  }),
  sampleAccount(w, {
    id: 'sample-usd',
    name: w('dollarSavings'),
    color: '#2bb673',
    currency: 'USD',
    current_balance: 1200,
    last_4_digits: '0573',
    card_base: 'gradient',
    color_secondary: '#0b3d91',
  }),
  sampleAccount(w, {
    id: 'sample-credito',
    name: w('credit'),
    color: '#e4572e',
    type: 'credit_card',
    current_balance: -26400,
    credit_limit: 120000,
    last_4_digits: '9910',
    network: 'visa',
    card_finish: 'metal',
  }),
];

export const sampleMoves = (w: Words): MoveRowData[] => [
  {
    id: 'demo-1',
    type: 'expense',
    description: w('groceries'),
    date: '2026-11-24',
    amount: 3420,
    account_id: 'sample-nomina',
    category: { name: w('food'), icon: 'mdi-cart' },
    account: { name: w('payroll'), currency: 'DOP' },
  },
  {
    id: 'demo-2',
    type: 'income',
    description: w('payday'),
    date: '2026-11-22',
    amount: 42500,
    account_id: 'sample-nomina',
    category: { name: w('salary'), icon: 'mdi-cash' },
    account: { name: w('payroll'), currency: 'DOP' },
  },
  {
    id: 'demo-3',
    type: 'expense',
    description: w('powerBill'),
    date: '2026-11-20',
    amount: 2150,
    account_id: 'sample-nomina',
    category: { name: w('utilities'), icon: 'mdi-lightbulb' },
    account: { name: w('payroll'), currency: 'DOP' },
  },
];
