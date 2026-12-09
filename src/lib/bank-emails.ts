/**
 * "Correos del banco" (doc 06 §3.3): provider setup steps, Gmail OR filter builder, Outlook/other
 * domain rows and bank branding enrichment. Pure logic only; nothing here moves money.
 */
import { BANK_SENDERS, type BankSenders } from '@/features/ingestion/core/banks/catalog';
import type { ForwardingStatus } from './ingestion';

export const EMAIL_PROVIDERS = ['gmail', 'outlook', 'other'] as const;
export type EmailProvider = (typeof EMAIL_PROVIDERS)[number];

export const SETUP_STEPS = ['forward', 'confirm', 'filter', 'onlyNew'] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];

export const OUTLOOK_STEPS = ['openRules', 'conditionAction', 'saveNew'] as const;
export type OutlookStep = (typeof OUTLOOK_STEPS)[number];

export const OTHER_STEPS = ['otherRule', 'otherDomains'] as const;
export type OtherStep = (typeof OTHER_STEPS)[number];

export type ProviderStep = SetupStep | OutlookStep | OtherStep;

const DEFAULT_BRAND_COLOR = '#1f4bff';

/**
 * Only what arrived proves a step: Gmail's confirmation proves the address, a bank email proves
 * everything. Nothing is marked done because a button was tapped.
 */
export function setupProgress(status: ForwardingStatus | null): { current: SetupStep | null; done: SetupStep[] } {
  if (!status) return { current: null, done: [] };
  if (status.kind === 'waiting') return { current: 'forward', done: [] };
  if (status.kind === 'gmail_confirmation') return { current: 'confirm', done: ['forward'] };
  return { current: null, done: [...SETUP_STEPS] };
}

/** Ordered steps for a given email provider. */
export function providerSteps(provider: EmailProvider): readonly ProviderStep[] {
  if (provider === 'gmail') return SETUP_STEPS;
  if (provider === 'outlook') return OUTLOOK_STEPS;
  return OTHER_STEPS;
}

/**
 * Hides Gmail forwarding confirmation outside the Gmail tab (Q7: Outlook rules need no
 * confirmation and must never show Gmail instructions or status).
 */
export function visibleStatusForProvider(
  provider: EmailProvider,
  status: ForwardingStatus | null,
): ForwardingStatus | null {
  if (!status) return null;
  if (status.kind === 'gmail_confirmation' && provider !== 'gmail') {
    return { kind: 'waiting' };
  }
  return status;
}

/** Step progress per provider based strictly on real email arrivals. */
export function providerProgress(
  provider: EmailProvider,
  status: ForwardingStatus | null,
): { current: ProviderStep | null; done: ProviderStep[] } {
  if (provider === 'gmail') return setupProgress(status);
  if (!status) return { current: null, done: [] };
  const steps = providerSteps(provider);
  if (status.kind === 'receiving') return { current: null, done: [...steps] };
  return { current: steps[0] ?? null, done: [] };
}

/** Builds Gmail's "From" OR query for the selected catalog banks (empty string if none chosen). */
export function gmailFilterForBanks(
  selectedIds: ReadonlySet<string>,
  catalog: readonly Pick<BankSenders, 'id' | 'domains' | 'knownSubdomains'>[] = BANK_SENDERS,
): string {
  const seen = new Set<string>();
  const domains: string[] = [];
  for (const bank of catalog) {
    if (!selectedIds.has(bank.id)) continue;
    for (const d of [...bank.domains, ...(bank.knownSubdomains ?? [])]) {
      if (!seen.has(d)) {
        seen.add(d);
        domains.push(d);
      }
    }
  }
  return domains.join(' OR ');
}

export interface InstitutionBrand {
  name: string;
  bank_code?: string | null;
  logo_url?: string | null;
  brand_color_primary?: string | null;
  text_theme?: string | null;
}

interface AccountWithInstitution {
  type: string;
  institution?: InstitutionBrand | null;
}

export interface EnrichedSupportedBank {
  id: string;
  name: string;
  yours: boolean;
  domains: string[];
  logoUrl: string | null;
  brandColor: string;
  textTheme: 'light' | 'dark';
  code: string;
}

export interface UnsupportedBankInfo {
  name: string;
  logoUrl: string | null;
  brandColor: string;
  textTheme: 'light' | 'dark';
  code: string;
}

export interface DomainRow {
  bankId: string;
  bankName: string;
  domain: string;
  logoUrl: string | null;
  brandColor: string;
  textTheme: 'light' | 'dark';
  code: string;
  yours: boolean;
}

/** Crisp 2-letter fallback monogram when an institution logo image is absent or offline. */
export function bankMonogram(name: string): string {
  const normalized = name.toLowerCase();
  if (normalized.includes('bhd')) return 'BH';
  if (normalized.includes('apap') || normalized.includes('asociación popular')) return 'AP';
  if (normalized.includes('popular')) return 'BP';
  if (normalized.includes('banreservas')) return 'BR';
  if (normalized.includes('lafise')) return 'LA';
  if (normalized.includes('qik')) return 'QK';
  if (normalized.includes('scotiabank')) return 'SB';
  if (normalized.includes('banesco')) return 'BN';

  const words = name
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length >= 2) {
    return `${words[0][0]}${words[1][0]}`.toUpperCase();
  }
  return (words[0]?.slice(0, 2) || 'BK').toUpperCase();
}

function normalizeTextTheme(theme: string | null | undefined): 'light' | 'dark' {
  return theme === 'dark' ? 'dark' : 'light';
}

/**
 * The banks YBank reads, marking the person's, and the person's banks it does not read yet. An
 * institution's bank_code is set by the DB only for banks with an adapter; cash is not a bank.
 */
export function banksForPerson(
  accounts: readonly AccountWithInstitution[],
  catalog: readonly Pick<BankSenders, 'id' | 'name'>[] = BANK_SENDERS,
): { banks: { id: string; name: string; yours: boolean }[]; notRead: string[] } {
  const banking = accounts.filter((a) => a.type !== 'cash' && a.institution);
  const read = new Set(catalog.map((b) => b.id));
  const yours = new Set(banking.map((a) => a.institution?.bank_code).filter((code): code is string => Boolean(code)));
  const notRead = new Set(
    banking.filter((a) => !a.institution?.bank_code || !read.has(a.institution.bank_code)).map((a) => a.institution!.name),
  );
  return {
    banks: catalog.map((b) => ({ id: b.id, name: b.name, yours: yours.has(b.id) })),
    notRead: [...notRead].sort((a, b) => a.localeCompare(b, 'es')),
  };
}

/**
 * Enriches catalog banks and unsupported user banks with institution logos and brand colors,
 * ordering the person's own banks first.
 */
export function enrichedBanksForPerson(
  accounts: readonly AccountWithInstitution[],
  institutions: readonly InstitutionBrand[],
  catalog: readonly Pick<BankSenders, 'id' | 'name' | 'domains' | 'knownSubdomains'>[] = BANK_SENDERS,
): { banks: EnrichedSupportedBank[]; notRead: UnsupportedBankInfo[] } {
  const banking = accounts.filter((a) => a.type !== 'cash' && a.institution);
  const readIds = new Set(catalog.map((b) => b.id));
  const yoursCodes = new Set(
    banking.map((a) => a.institution?.bank_code).filter((code): code is string => Boolean(code)),
  );

  const brandByCode = new Map<string, InstitutionBrand>();
  const brandByName = new Map<string, InstitutionBrand>();
  for (const inst of institutions) {
    if (inst.bank_code) brandByCode.set(inst.bank_code, inst);
    brandByName.set(inst.name.toLowerCase(), inst);
  }
  for (const acc of banking) {
    const inst = acc.institution;
    if (!inst) continue;
    if (inst.bank_code && !brandByCode.has(inst.bank_code)) {
      brandByCode.set(inst.bank_code, inst);
    }
    if (!brandByName.has(inst.name.toLowerCase())) {
      brandByName.set(inst.name.toLowerCase(), inst);
    }
  }

  const enriched: EnrichedSupportedBank[] = catalog.map((entry) => {
    const brand = brandByCode.get(entry.id);
    const seen = new Set<string>();
    const domains: string[] = [];
    for (const d of [...entry.domains, ...(entry.knownSubdomains ?? [])]) {
      if (!seen.has(d)) {
        seen.add(d);
        domains.push(d);
      }
    }
    return {
      id: entry.id,
      name: entry.name,
      yours: yoursCodes.has(entry.id),
      domains,
      logoUrl: brand?.logo_url ?? null,
      brandColor: brand?.brand_color_primary || DEFAULT_BRAND_COLOR,
      textTheme: normalizeTextTheme(brand?.text_theme),
      code: bankMonogram(entry.name),
    };
  });

  // Put the person's banks first, keeping catalog order within each group.
  const banks = [
    ...enriched.filter((b) => b.yours),
    ...enriched.filter((b) => !b.yours),
  ];

  const unsupportedNames = new Set(
    banking
      .filter((a) => !a.institution?.bank_code || !readIds.has(a.institution.bank_code))
      .map((a) => a.institution!.name),
  );
  const notRead: UnsupportedBankInfo[] = [...unsupportedNames]
    .sort((a, b) => a.localeCompare(b, 'es'))
    .map((name) => {
      const brand = brandByName.get(name.toLowerCase());
      return {
        name,
        logoUrl: brand?.logo_url ?? null,
        brandColor: brand?.brand_color_primary || DEFAULT_BRAND_COLOR,
        textTheme: normalizeTextTheme(brand?.text_theme),
        code: bankMonogram(name),
      };
    });

  return { banks, notRead };
}

/** Splits supported bank sender domains into the person's own banks vs all other supported banks. */
export function domainRowsForPerson(
  banks: readonly EnrichedSupportedBank[],
): { yoursDomains: DomainRow[]; otherDomains: DomainRow[] } {
  const yoursDomains: DomainRow[] = [];
  const otherDomains: DomainRow[] = [];

  for (const bank of banks) {
    const target = bank.yours ? yoursDomains : otherDomains;
    for (const domain of bank.domains) {
      target.push({
        bankId: bank.id,
        bankName: bank.name,
        domain,
        logoUrl: bank.logoUrl,
        brandColor: bank.brandColor,
        textTheme: bank.textTheme,
        code: bank.code,
        yours: bank.yours,
      });
    }
  }

  return { yoursDomains, otherDomains };
}
