import { describe, expect, it } from 'vitest';
import { banksForPerson, setupProgress } from './bank-emails';

const catalog = [
  { id: 'apap', name: 'APAP', domains: ['apap.com.do'] },
  { id: 'bhd', name: 'BHD', domains: ['bhd.com.do'] },
  { id: 'popular', name: 'Banco Popular', domains: ['popularenlinea.com'] },
];
const account = (type: string, name: string | null, bank_code: string | null = null) => ({
  type,
  institution: name ? { name, bank_code } : null,
});

describe('setupProgress', () => {
  it('nothing arrived: the first step is the one to do', () => {
    expect(setupProgress({ kind: 'waiting' })).toEqual({ current: 'forward', done: [] });
  });

  it("Gmail's confirmation arrived: the address works, confirming is next", () => {
    const status = { kind: 'gmail_confirmation', at: '2026-12-02T10:00:00Z', confirmationUrl: null } as const;
    expect(setupProgress(status)).toEqual({ current: 'confirm', done: ['forward'] });
  });

  it('bank emails arrive: every step is done', () => {
    expect(setupProgress({ kind: 'receiving', lastReceivedAt: '2026-12-02T10:00:00Z' })).toEqual({
      current: null,
      done: ['forward', 'confirm', 'filter', 'onlyNew'],
    });
  });

  it('while unknown (loading or failed) it claims nothing', () => {
    expect(setupProgress(null)).toEqual({ current: null, done: [] });
  });
});

describe('banksForPerson', () => {
  it('lists every bank YBank reads, marking the ones the person has accounts in', () => {
    const { banks } = banksForPerson([account('savings', 'Banco Popular', 'popular'), account('credit_card', 'Banco Popular', 'popular')], catalog);
    expect(banks).toEqual([
      { id: 'apap', name: 'APAP', yours: false },
      { id: 'bhd', name: 'BHD', yours: false },
      { id: 'popular', name: 'Banco Popular', yours: true },
    ]);
  });

  it('names, once each, the banks of the person whose emails are not read yet', () => {
    const { notRead } = banksForPerson(
      [account('savings', 'Banesco'), account('checking', 'JMMB Bank', 'jmmb'), account('credit_card', 'Banesco'), account('savings', 'BHD', 'bhd')],
      catalog,
    );
    expect(notRead).toEqual(['Banesco', 'JMMB Bank']);
  });

  it('cash is not a bank, and an account with no institution says nothing', () => {
    expect(banksForPerson([account('cash', 'Efectivo / Cartera'), account('savings', null)], catalog).notRead).toEqual([]);
  });

  it('no accounts: the list, with none marked', () => {
    const { banks, notRead } = banksForPerson([], catalog);
    expect(banks.every((b) => !b.yours)).toBe(true);
    expect(notRead).toEqual([]);
  });
});
