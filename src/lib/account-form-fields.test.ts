import { describe, expect, it } from 'vitest';
import { accountFormFields } from './account-form-fields';

describe('accountFormFields', () => {
  it('savings and checking: own digits of the account, no expiry or network, may carry a debit card', () => {
    for (const type of ['savings', 'checking'] as const) {
      expect(accountFormFields(type)).toEqual({
        institution: 'required',
        digits: 'account',
        expiry: false,
        network: false,
        debitCard: true,
        credit: false,
      });
    }
  });

  it('credit card: the card itself has digits, expiry and network', () => {
    expect(accountFormFields('credit_card')).toEqual({
      institution: 'required',
      digits: 'card',
      expiry: true,
      network: true,
      debitCard: false,
      credit: true,
    });
  });

  it('investment: the bank is optional (a wallet, a broker or a certificate), no card fields', () => {
    expect(accountFormFields('investment')).toEqual({
      institution: 'optional',
      digits: 'card',
      expiry: false,
      network: false,
      debitCard: false,
      credit: false,
    });
  });

  it('cash: no bank and nothing of a card', () => {
    expect(accountFormFields('cash')).toEqual({
      institution: 'none',
      digits: 'none',
      expiry: false,
      network: false,
      debitCard: false,
      credit: false,
    });
  });
});
