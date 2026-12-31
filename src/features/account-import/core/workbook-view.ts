import type {
  ImportAccountRowInput,
  ImportMovementStatus,
  ImportWorkbookEffect,
  ImportWorkbookRpcResult,
  WorkbookImportInput,
} from './types';

/** The same match import_workbook makes for an account name: case-insensitive, trimmed. */
function accountKey(name: string | null | undefined): string {
  return (name ?? '').trim().toLowerCase();
}

export interface WorkbookSaveCounts {
  accounts: number;
  /** Movements that will be saved: history and new. */
  movements: number;
  exists: number;
  /** Nothing in the file would be saved: every movement is already in YBank. */
  nothingToSave: boolean;
}

export function workbookSaveCounts(
  input: WorkbookImportInput,
  result: ImportWorkbookRpcResult | null,
): WorkbookSaveCounts {
  const movements = result
    ? result.movements.history + result.movements.new
    : input.movements.length;
  const exists = result ? result.movements.exists : 0;
  return {
    accounts: input.accounts.length,
    movements,
    exists,
    nothingToSave: input.accounts.length === 0 && movements === 0,
  };
}

/** The movements of one account in the file, and what the import does to that account. */
export interface MovementGroup {
  key: string;
  name: string;
  count: number;
  history: number;
  new: number;
  exists: number;
  /** The Cuentas row when the account is created by this same file. */
  fileAccount: ImportAccountRowInput | null;
  /** Balance before and after, for an account already in YBank. */
  effect: ImportWorkbookEffect | null;
}

/** Groups the movement rows by account, in the order they first appear in the sheet. */
export function movementGroups(
  input: WorkbookImportInput,
  result: ImportWorkbookRpcResult,
): MovementGroup[] {
  const statusByRow = new Map<number, ImportMovementStatus>();
  for (const r of result.rows) statusByRow.set(r.row, r.status);

  const effects = new Map<string, ImportWorkbookEffect>();
  for (const e of result.effects) effects.set(accountKey(e.name), e);

  const fileAccounts = new Map<string, ImportAccountRowInput>();
  for (const a of input.accounts) {
    const key = accountKey(a.name);
    if (key && !fileAccounts.has(key)) fileAccounts.set(key, a);
  }

  const groups = new Map<string, MovementGroup>();
  for (const movement of input.movements) {
    const key = accountKey(movement.account);
    const status = statusByRow.get(movement.row);
    if (!key || !status) continue;
    let group = groups.get(key);
    if (!group) {
      const fileAccount = fileAccounts.get(key) ?? null;
      group = {
        key,
        name: fileAccount?.name ?? movement.account ?? '',
        count: 0,
        history: 0,
        new: 0,
        exists: 0,
        fileAccount,
        effect: fileAccount ? null : (effects.get(key) ?? null),
      };
      groups.set(key, group);
    }
    group.count += 1;
    group[status] += 1;
  }
  return [...groups.values()];
}

/** Rows with at least one error, across both sheets (an error names its sheet and row). */
export function failingRowCount(errors: { sheet: string; row: number }[]): number {
  return new Set(errors.map((e) => `${e.sheet}:${e.row}`)).size;
}
