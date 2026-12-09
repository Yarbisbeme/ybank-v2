import type { AccountType } from '@/types';

/**
 * Which fields the account editor shows for each type (maquetas/formulario-por-tipo, doc
 * tarjetas-de-debito §2). An account does not expire and has no network: those belong to a card,
 * either the credit card itself or the debit card of a savings or checking account.
 */
export interface AccountFormFields {
  /** 'optional': an investment can be a wallet, a broker or a certificate, not a bank. */
  institution: 'required' | 'optional' | 'none';
  /** 'account': the account's own digits ("de la cuenta"); 'card': plain last 4 digits. */
  digits: 'account' | 'card' | 'none';
  expiry: boolean;
  network: boolean;
  /** Savings and checking may carry one debit card (optional). */
  debitCard: boolean;
  /** Limit, available, dollar side, cutoff and payoff days. */
  credit: boolean;
}

export function accountFormFields(type: AccountType | string): AccountFormFields {
  switch (type) {
    case 'credit_card':
      return { institution: 'required', digits: 'card', expiry: true, network: true, debitCard: false, credit: true };
    case 'investment':
      return { institution: 'optional', digits: 'card', expiry: false, network: false, debitCard: false, credit: false };
    case 'cash':
      return { institution: 'none', digits: 'none', expiry: false, network: false, debitCard: false, credit: false };
    default:
      return { institution: 'required', digits: 'account', expiry: false, network: false, debitCard: true, credit: false };
  }
}
