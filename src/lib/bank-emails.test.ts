import { describe, expect, it } from 'vitest';
import { gmailFilterQuery } from '@/features/ingestion/core/banks/catalog';
import {
  EMAIL_PROVIDERS,
  OTHER_STEPS,
  OUTLOOK_STEPS,
  SETUP_STEPS,
  bankMonogram,
  banksForPerson,
  domainRowsForPerson,
  enrichedBanksForPerson,
  gmailFilterForBanks,
  providerProgress,
  providerSteps,
  setupProgress,
  visibleStatusForProvider,
} from './bank-emails';

const catalog = [
  { id: 'apap', name: 'APAP', domains: ['apap.com.do'], knownSubdomains: ['statements.apap.com.do'] },
  { id: 'bhd', name: 'BHD', domains: ['bhd.com.do', 'bhdleon.com.do'] },
  { id: 'popular', name: 'Banco Popular', domains: ['popularenlinea.com'] },
];

const institutions = [
  {
    name: 'Asociación Popular (APAP)',
    bank_code: 'apap',
    logo_url: 'https://example.test/apap.png',
    brand_color_primary: '#ffcc00',
    text_theme: 'dark' as const,
  },
  {
    name: 'Banco BHD',
    bank_code: 'bhd',
    logo_url: 'https://example.test/bhd.png',
    brand_color_primary: '#007a33',
    text_theme: 'light' as const,
  },
  {
    name: 'Banco Popular',
    bank_code: 'popular',
    logo_url: 'https://example.test/popular.png',
    brand_color_primary: '#0047cc',
    text_theme: 'light' as const,
  },
  {
    name: 'Banesco',
    bank_code: null,
    logo_url: 'https://example.test/banesco.png',
    brand_color_primary: '#73be43',
    text_theme: 'dark' as const,
  },
];

const account = (
  type: string,
  name: string | null,
  bank_code: string | null = null,
  extra: Partial<{ logo_url: string | null; brand_color_primary: string | null; text_theme: 'light' | 'dark' }> = {},
) => ({
  type,
  institution: name ? { name, bank_code, ...extra } : null,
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

describe('providers, status isolation and step progression', () => {
  it('defines Gmail, Outlook and Other providers with their respective step lists', () => {
    expect(EMAIL_PROVIDERS).toEqual(['gmail', 'outlook', 'other']);
    expect(providerSteps('gmail')).toEqual(SETUP_STEPS);
    expect(providerSteps('outlook')).toEqual(OUTLOOK_STEPS);
    expect(providerSteps('other')).toEqual(OTHER_STEPS);
  });

  it('hides Gmail forwarding confirmation when viewing Outlook or Otro correo (Q7)', () => {
    const gmailConfirm = {
      kind: 'gmail_confirmation' as const,
      at: '2026-12-08T10:00:00Z',
      confirmationUrl: 'https://mail-settings.google.com/mail/vf-123',
    };
    expect(visibleStatusForProvider('gmail', gmailConfirm)).toEqual(gmailConfirm);
    expect(visibleStatusForProvider('outlook', gmailConfirm)).toEqual({ kind: 'waiting' });
    expect(visibleStatusForProvider('other', gmailConfirm)).toEqual({ kind: 'waiting' });
    expect(visibleStatusForProvider('outlook', null)).toBeNull();
    const receiving = { kind: 'receiving' as const, lastReceivedAt: '2026-12-08T10:00:00Z' };
    expect(visibleStatusForProvider('outlook', receiving)).toEqual(receiving);
  });

  it('tracks providerProgress honestly without confirmation steps in Outlook or Other', () => {
    const gmailConfirm = { kind: 'gmail_confirmation' as const, at: '2026-12-08T10:00:00Z', confirmationUrl: null };
    expect(providerProgress('gmail', gmailConfirm)).toEqual({ current: 'confirm', done: ['forward'] });
    expect(providerProgress('outlook', gmailConfirm)).toEqual({ current: 'openRules', done: [] });
    expect(providerProgress('other', gmailConfirm)).toEqual({ current: 'otherRule', done: [] });

    const receiving = { kind: 'receiving' as const, lastReceivedAt: '2026-12-08T10:00:00Z' };
    expect(providerProgress('outlook', receiving)).toEqual({ current: null, done: [...OUTLOOK_STEPS] });
    expect(providerProgress('other', receiving)).toEqual({ current: null, done: [...OTHER_STEPS] });
    expect(providerProgress('outlook', null)).toEqual({ current: null, done: [] });
  });
});

describe('gmailFilterForBanks', () => {
  it('matches gmailFilterQuery when all catalog banks are selected', () => {
    const allIds = new Set(['apap', 'banreservas', 'bhd', 'lafise', 'popular', 'qik', 'scotiabank']);
    expect(gmailFilterForBanks(allIds)).toBe(gmailFilterQuery());
  });

  it('builds an OR filter with domains and knownSubdomains for only selected banks', () => {
    expect(gmailFilterForBanks(new Set(['apap', 'bhd']), catalog)).toBe(
      'apap.com.do OR statements.apap.com.do OR bhd.com.do OR bhdleon.com.do',
    );
    expect(gmailFilterForBanks(new Set(), catalog)).toBe('');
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

describe('bankMonogram, enrichedBanksForPerson and domainRowsForPerson', () => {
  it('computes crisp 2-letter monograms for Dominican banks and generic names', () => {
    expect(bankMonogram('Banco BHD')).toBe('BH');
    expect(bankMonogram('Banco Popular')).toBe('BP');
    expect(bankMonogram('Asociación Popular (APAP)')).toBe('AP');
    expect(bankMonogram('Banreservas')).toBe('BR');
    expect(bankMonogram('Banco Lafise')).toBe('LA');
    expect(bankMonogram('Qik Banco Digital')).toBe('QK');
    expect(bankMonogram('Scotiabank')).toBe('SB');
    expect(bankMonogram('Banesco')).toBe('BN');
  });

  it('prioritizes the person banks first, enriches logos and brand colors, and extracts unsupported banks excluding cash', () => {
    const { banks, notRead } = enrichedBanksForPerson(
      [
        account('savings', 'Banco BHD', 'bhd'),
        account('savings', 'Banesco', null, { logo_url: 'https://example.test/banesco.png', brand_color_primary: '#73be43', text_theme: 'dark' }),
        account('cash', 'Efectivo / Cartera', null),
      ],
      institutions,
      catalog,
    );

    expect(banks.map((b) => b.id)).toEqual(['bhd', 'apap', 'popular']);
    expect(banks[0]).toEqual({
      id: 'bhd',
      name: 'BHD',
      yours: true,
      domains: ['bhd.com.do', 'bhdleon.com.do'],
      logoUrl: 'https://example.test/bhd.png',
      brandColor: '#007a33',
      textTheme: 'light',
      code: 'BH',
    });
    expect(banks[1].logoUrl).toBe('https://example.test/apap.png');
    expect(banks[1].textTheme).toBe('dark');
    expect(notRead).toEqual([
      {
        name: 'Banesco',
        logoUrl: 'https://example.test/banesco.png',
        brandColor: '#73be43',
        textTheme: 'dark',
        code: 'BN',
      },
    ]);
  });

  it('splits supported banks into yoursDomains and otherDomains preserving domain order', () => {
    const { banks } = enrichedBanksForPerson([account('savings', 'Banco BHD', 'bhd')], institutions, catalog);
    const { yoursDomains, otherDomains } = domainRowsForPerson(banks);
    expect(yoursDomains.map((d) => d.domain)).toEqual(['bhd.com.do', 'bhdleon.com.do']);
    expect(otherDomains.map((d) => d.domain)).toEqual(['apap.com.do', 'statements.apap.com.do', 'popularenlinea.com']);
  });
});
