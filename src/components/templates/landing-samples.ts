import type { Account, Institution } from '@/types';
import type { MoveRowData } from '@/components/organisms';

/**
 * Fictional data for the public landing page. Labelled "Ejemplo" where shown;
 * never real people, banks or amounts.
 */

const SAMPLE_BANK: Institution = {
  id: 'sample-bank',
  name: 'Tu banco',
  logo_url: null,
  exchange_rate_adjustment: 0,
  exchange_rate_buy_adjustment: 0,
  created_at: '2026-01-01T00:00:00Z',
  brand_color_primary: '#1f4bff',
};

function sampleAccount(fields: Partial<Account> & Pick<Account, 'id' | 'name' | 'color'>): Account {
  return {
    user_id: 'sample',
    institution_id: SAMPLE_BANK.id,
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
    institution: SAMPLE_BANK,
    ...fields,
  };
}

/** The hero stack: pesos, dollars and a credit card, each in its own colour. */
export const SAMPLE_ACCOUNTS: Account[] = [
  sampleAccount({
    id: 'sample-nomina',
    name: 'Nómina',
    color: '#1f4bff',
    current_balance: 48250,
    last_4_digits: '4821',
  }),
  sampleAccount({
    id: 'sample-usd',
    name: 'Ahorro en dólares',
    color: '#2bb673',
    currency: 'USD',
    current_balance: 1200,
    last_4_digits: '0573',
    card_base: 'gradient',
    color_secondary: '#0b3d91',
  }),
  sampleAccount({
    id: 'sample-credito',
    name: 'Crédito',
    color: '#e4572e',
    type: 'credit_card',
    current_balance: -26400,
    credit_limit: 120000,
    last_4_digits: '9910',
    network: 'visa',
    card_finish: 'metal',
  }),
];

export const SAMPLE_MOVES: MoveRowData[] = [
  {
    id: 'demo-1',
    type: 'expense',
    description: 'Supermercado',
    date: '2026-11-24',
    amount: 3420,
    account_id: 'sample-nomina',
    category: { name: 'Alimentación', icon: 'mdi-cart' },
    account: { name: 'Nómina', currency: 'DOP' },
  },
  {
    id: 'demo-2',
    type: 'income',
    description: 'Quincena',
    date: '2026-11-22',
    amount: 42500,
    account_id: 'sample-nomina',
    category: { name: 'Salario', icon: 'mdi-cash' },
    account: { name: 'Nómina', currency: 'DOP' },
  },
  {
    id: 'demo-3',
    type: 'expense',
    description: 'Factura de luz',
    date: '2026-11-20',
    amount: 2150,
    account_id: 'sample-nomina',
    category: { name: 'Servicios', icon: 'mdi-lightbulb' },
    account: { name: 'Nómina', currency: 'DOP' },
  },
];
