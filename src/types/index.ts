import type { CardBaseValue, CardFinishValue, CardNetworkValue, CardShapeIntensityValue } from "@/lib/validation";
import { ReactNode } from "react";

// ==========================================
// 1. VALORES FIJOS Y TIPOS GLOBALES
// ==========================================

// Enums kept in sync with Supabase (see the add_missing_enums migration).

export const TransactionType = {
  INCOME: 'income',
  EXPENSE: 'expense',
  TRANSFER: 'transfer',
  PAYMENT: 'payment',
} as const;
export type TransactionType = typeof TransactionType[keyof typeof TransactionType];

export const AccountType = {
  CHECKING: 'checking',
  SAVINGS: 'savings',
  CREDIT_CARD: 'credit_card',
  INVESTMENT: 'investment',
  CASH: 'cash',
} as const;
export type AccountType = typeof AccountType[keyof typeof AccountType];

export const CurrencyCode = {
  DOP: 'DOP',
  USD: 'USD',
} as const;
export type CurrencyCode = typeof CurrencyCode[keyof typeof CurrencyCode];

export const CustomPattern = {
  SOLID: 'solid',
  WAVES: 'waves',
  GEOMETRIC: 'geometric',
  MESH: 'mesh',
  LINES: 'lines',
  DOTS: 'dots',
  CURVE: 'curve',
} as const;
export type CustomPattern = typeof CustomPattern[keyof typeof CustomPattern];

export const CustomTextTheme = {
  LIGHT: 'light',
  DARK: 'dark',
} as const;
export type CustomTextTheme = typeof CustomTextTheme[keyof typeof CustomTextTheme];

export const TransactionStatus = {
  PENDING: 'pending',
  PENDING_MATCH: 'pending_match',
  POSTED: 'posted',
  COMPLETED: 'completed',
  RECONCILED: 'reconciled',
} as const;
export type TransactionStatus = typeof TransactionStatus[keyof typeof TransactionStatus];

export const TaxType = {
  ITBIS: 'ITBIS',
  PROPINA: 'PROPINA',
  NONE: 'NONE',
} as const;
export type TaxType = typeof TaxType[keyof typeof TaxType];

/** Who created a movement (transactions.origin, doc 06 §5.8). */
export type TransactionOrigin = 'manual' | 'email_auto' | 'email_reviewed' | 'adjustment' | 'scheduled'

export const Operation = {
  BUY: 'buy',
  SELL: 'sell',
} as const;
export type Operation = typeof Operation[keyof typeof Operation];

export const PaymentMethod = {
  CASH: 'cash',
  CARD: 'card',
  TRANSFER: 'transfer',
  MOBILE_PAY: 'mobile_pay',
  CHECK: 'check',
  DIRECT_DEBIT: 'direct_debit',
  OTHER: 'other',
} as const;
export type PaymentMethod = typeof PaymentMethod[keyof typeof PaymentMethod];

// UI types (no están en Supabase)
export type ModalType = 'transaction' | 'account' | 'tag' | null;
export type SettingsTab = 'profile' | 'preferences' | 'security' | 'notifications';
export type CategoryType = 'income' | 'expense';

// ==========================================
// 2. ENTIDADES DE LA BASE DE DATOS
// ==========================================

export interface Institution {
  id: string;
  name: string;
  logo_url: string | null;
  // Vitales para el cálculo de tasas
  exchange_rate_adjustment: number;     // Margen Venta (+)
  exchange_rate_buy_adjustment: number; // Margen Compra (-)
  created_at: string;

  brand_color_primary: string;
  brand_color_secondary?: string;
  /** The ingestion adapter's code (BankEvent.bankId), to tell which account a bank email is from. */
  bank_code?: string | null;
  card_pattern?: CustomPattern;
  text_theme?: CustomTextTheme;
}

export interface Account {
  id: string;
  user_id: string;
  institution_id: string | null;
  
  name: string;
  type: AccountType;
  currency: CurrencyCode;

  color: string;
  color_secondary: string | null; // second card colour for gradients; null = derived by the UI
  card_base: CardBaseValue;
  card_shape_intensity: CardShapeIntensityValue;
  card_finish: CardFinishValue;
  network: CardNetworkValue | null;
  custom_pattern: CustomPattern;
  custom_text_theme: CustomTextTheme;
  
  // Datos Financieros
  current_balance: number;
  initial_balance: number;
  
  // Datos de IA y Tarjetas
  last_4_digits: string | null; // "4288"
  expiry_date?: string | null;  // "12/28"
  credit_limit?: number | null;
  cutoff_day?: number | null;
  // Payment due day, the same every month (doc 09 §8).
  payoff_day?: number | null;
  // Dual-currency card: the secondary-currency side points to the primary (shared limit).
  linked_card_id?: string | null;
  
  // Control de Estado (Borrado Lógico) y Capital
  is_active: boolean;
  include_in_net_worth?: boolean; 
  
  created_at: string;
  updated_at: string;
  // Relaciones
  institution: Institution; 
}

// Unified category shape for system and user categories.
export interface Category {
  id: string;
  user_id: string | null;
  parent_id: string | null;
  name: string;
  type: CategoryType;
  icon: string;
  color: string;
  created_at: string;
  
  subcategories?: Category[];
}

export interface CategoryTree extends Category {
  subcategories: Category[];
}

export interface Transaction {
  id: string;
  user_id: string;
  account_id: string;
  category_id: string | null;
  
  transfer_to_account_id: string | null;
  
  type: TransactionType;
  description: string;
  date: string;
  status: TransactionStatus;
  payment_method: PaymentMethod | null;
  
  amount: number;
  target_amount?: number;
  exchange_rate?: number;
  is_balance_adjustment?: boolean; // "Ajuste de saldo": moves the balance, skipped by reports
  /** Who created it (doc 06 §5.8); set once by the DB, never by the app. */
  origin?: TransactionOrigin;

  created_at: string;

  account?: Account;           
  transfer_to_account?: Account; 
  category?: Category;
  tags?: Tag[];
}

export interface Tag {
  id: string;
  user_id: string;
  name: string;
}

// ==========================================
// 3. INPUT TYPES (Para formularios y Server Actions)
// ==========================================

export interface NavbarProps {
  user?: { name: string; email: string; avatarUrl?: string };
  accounts?: Account[];
  transactions?: Transaction[];
  tags?: Tag[];
  categories?: Category[];
}

export interface SidebarLinkProps {
  href: string;
  label: string;
  icon: React.ElementType;
  isActive: boolean;
  isLoading: boolean;
  onClick: (e: React.MouseEvent) => void;
}

export interface GlobalSearchProps {
  isOpen: boolean;
  onClose: () => void;
  query: string;
  setQuery: (q: string) => void;
  results: {
    accounts: Account[];
    transactions: Transaction[];
    tags: Tag[];
    categories: Category[];
  };
  expanded: { [key: string]: boolean };
  onToggleSection: (section: string) => void;
}

export interface EditCreateAccount {
  id?: string;
  name: string;
  type: AccountType;
  currency: CurrencyCode;
  color: string;
  color_secondary?: string | null;
  card_base?: CardBaseValue;
  card_shape_intensity?: CardShapeIntensityValue;
  card_finish?: CardFinishValue;
  network?: CardNetworkValue | null;
  custom_pattern: CustomPattern;
  custom_text_theme: CustomTextTheme;
  current_balance: number;
  last_4_digits: string | null; 
  
  institution?: Institution | null; // Opcional para poder usar Efectivo
  institution_id?: string | null;   // Agregado para arreglar el error TS
  initial_balance?: number;
  expiry_date?: string | null;
  credit_limit?: number | null;     // Para tarjetas de crédito
  cutoff_day?: number | null;       // Para tarjetas de crédito
  payoff_day?: number | null;       // Para tarjetas de crédito
  linked_card_id?: string | null;   // Parte en otra moneda de una tarjeta bimoneda
  is_active?: boolean;
  include_in_net_worth?: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface CreateAccountInput {
  name: string;
  institution_id?: string | null;
  type: AccountType;
  currency: CurrencyCode;
  initial_balance: number;
  last_4_digits?: string;
  credit_limit?: number;
  
  color?: string;
  color_secondary?: string | null;
  card_base?: CardBaseValue;
  card_shape_intensity?: CardShapeIntensityValue;
  card_finish?: CardFinishValue;
  network?: CardNetworkValue | null;
  custom_pattern?: CustomPattern;
  custom_text_theme?: CustomTextTheme;

  expiry_date?:string;
  cutoff_day?:string;
  is_active:boolean;
  include_in_net_worth?: boolean;
}

export interface UpdateAccountInput {
  name?: string;
  type?: AccountType;
  last_4_digits?: string;
  credit_limit?: number;
  is_active?: boolean;
  
  color?: string;
  color_secondary?: string | null;
  card_base?: CardBaseValue;
  card_shape_intensity?: CardShapeIntensityValue;
  card_finish?: CardFinishValue;
  network?: CardNetworkValue | null;
  custom_pattern?: CustomPattern;
  custom_text_theme?: CustomTextTheme;
}

export interface GetTransactionsParams {
  page?: number;     
  pageSize?: number; 
  accountId?: string; 
}

export interface CreateTransactionInput {
  account_id: string;
  category_id?: string; 
  
  transfer_to_account_id?: string;
  
  type: TransactionType;
  description: string;
  date: string; 
  amount: number; 
  payment_method?: PaymentMethod;
  
  target_amount?: number;
  exchange_rate?: number;

  tags?: string[]; 
}

export interface TransferInput {
  sourceAccountId: string;
  targetAccountId: string;
  amount: number;
  date: Date;
  description: string;
  manualExchangeRate?: number; 
}

export interface YBankStore {
  currency: CurrencyCode;
  preferredRate: SmartRateResult | null;
  setCurrency: (currency: 'DOP' | 'USD') => void;
  updateRateContext: (institutionId: string) => Promise<void>;
  preferredAccountId: string | null;
  isCalculatingRate: boolean;
  /** The last ask for a rate came back empty or failed. Not kept across launches. */
  rateUnavailable: boolean;
}

// ==========================================
// 4. UI TYPES (Componentes)
// ==========================================

export type Button = {
  logo: string;
  alt: string;
  cls?: string;
}

export type NotificationProps = {
    message: string;
    description?: string;
    icon?: ReactNode;
    type?: "success" | "error" | "info" | "warning" | "default";
    duration?: number;
}

export interface SmartRateResult {
  rate: number;           
  baseRate: number;       
  margin: number;         
  operation: Operation; 
  institutionName: string;
  /** RD date of the market rate behind it. */
  rateDate?: string;
}

export interface ModalState {
  isOpen: boolean;
  type: ModalType;
  payload: { 
    accountId?: string | null; 
    transactionId?: string | null; 
    categoryId?: string | null; 
    initialData?: TransactionFormData | null;
    forceEditMode?: boolean;
    /** Bank email being confirmed from the review queue (doc 06 §3.3). */
    reviewEmailId?: string | null;
    /** A scheduled rule opened from Programados to change it (the + form, prefilled). */
    editSchedule?: import('@/lib/schedules').ScheduleRule | null;
    /** New account filled from a bank email naming an account YBank does not have (Buzón). */
    accountPrefill?: {
      institutionId: string;
      last4: string | null;
      currency: string;
      /** The digits are the new account's debit card, not its own number. */
      asCard?: boolean;
    } | null;
    /** The card editor opens on this tab (an earned finish or colour to try, audit M13). */
    accountTab?: 'acabado' | 'color' | null;
    /** That email: read again once the new account is saved. */
    retryEmailId?: string | null;
  } | null;
  openModal: (type: ModalType, payload?: ModalState['payload']) => void;
  closeModal: () => void;
}

export interface ProfileUpdateInput {
  full_name?: string;
  avatar_url?: string | null;
  currency_preference?: CurrencyCode;
  primary_account_id?: string | null; 
  theme_preference?: CustomTextTheme | 'system' | 'auto';
  language?: 'es' | 'en';
  monthly_savings_goal?: string | number;
  phone?: string | null;
  bio?: string | null;
  theme?: CustomTextTheme | 'auto';
  onboarding_completed?: boolean;
  tour_completed?: boolean;
}

export interface TransactionItem {
  id: string;
  transaction_id: string;
  name: string;
  quantity: number;
  unit_price: number;
  tax_amount: number;
  tax_type: TaxType;
  discount_amount: number;
  total_price: number;
  category_id: string;
  created_at: string;
}

export interface BaseItem {
  _id?: string;
  id?: string;
  name?: string;
  unit_price?: string | number;
  quantity?: number;
  category_id?: string;
  category?: Category;
}

export interface SplitItem extends BaseItem {
  _id: string;
  name: string;
  unit_price: string;
  quantity: number;
  category_id: string;
  category?: Category;
}

export interface DisplayItem extends BaseItem {
  id: string;
  name?: string;
  unit_price?: number;
  quantity?: number;
  category?: Category;
  category_id?: string;
}

export interface TransactionFormData {
  id?: string;
  type: TransactionType;
  account_id: string;
  category_id?: string | null;
  transfer_to_account_id?: string | null;
  description: string;
  note?: string;
  date: string;
  amount: number;
  payment_method?: PaymentMethod | null;
  target_amount?: number;
  exchange_rate?: number;
  tags?: string[] | { tag?: { id: string } }[];
  items?: BaseItem[];
  is_split_child?: boolean;
  category?: Category;
  account?: Account;
  transfer_to_account?: Account;
}