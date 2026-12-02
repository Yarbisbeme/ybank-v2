/**
 * "Correos del banco" (doc 06 §3.3): which setup step the person is on and which of their banks
 * YBank reads. Decides what the screen shows; nothing here moves money.
 */
import { BANK_SENDERS, type BankSenders } from '@/features/ingestion/core/banks/catalog';
import type { ForwardingStatus } from './ingestion';

export const SETUP_STEPS = ['forward', 'confirm', 'filter', 'onlyNew'] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];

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

interface AccountWithInstitution {
  type: string;
  institution?: { name: string; bank_code?: string | null } | null;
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
