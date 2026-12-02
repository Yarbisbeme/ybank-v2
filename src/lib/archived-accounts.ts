/** An archived account as the list reads it (accounts with is_active = false). */
export interface ArchivedAccountLike {
  id: string;
  name: string;
  currency: string;
  /** Set on the dollar side of a dual card: it points to its card. */
  linked_card_id: string | null;
  institution: { name?: string | null } | null;
}

export interface ArchivedAccountRow<T extends ArchivedAccountLike = ArchivedAccountLike> {
  id: string;
  name: string;
  bankName: string | null;
  /** The card's currency first, then its dollar side's, if it is a dual card. */
  currencies: string[];
  /** The account and its dollar side: what reactivating or deleting acts on. */
  familyIds: string[];
  /**
   * Only a hint for showing "Eliminar": the account and its dollar side have no movements.
   * delete_account decides (ybank.account_has_movements); an unknown count never offers it.
   */
  canDelete: boolean;
  /** The card's whole account: the sheet draws its real face (art-direction exam, identity). */
  account: T;
}

/**
 * "Cuentas archivadas": one entry per account, a dual card as one (its dollar side is managed
 * with it, never alone). movementCounts holds movements per account id, as source or destination.
 */
export function archivedAccountRows<T extends ArchivedAccountLike>(
  accounts: T[],
  movementCounts: Record<string, number>,
): ArchivedAccountRow<T>[] {
  return accounts
    .filter((a) => !a.linked_card_id)
    .map((card) => {
      const dollarSides = accounts.filter((a) => a.linked_card_id === card.id);
      const family = [card, ...dollarSides];
      const familyIds = family.map((a) => a.id);
      return {
        id: card.id,
        name: card.name,
        bankName: card.institution?.name ?? null,
        currencies: family.map((a) => a.currency),
        familyIds,
        canDelete: familyIds.every((id) => movementCounts[id] === 0),
        account: card,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'es'));
}

/**
 * The cards the sheet shows: the archived ones plus those just reactivated, which stay in their
 * place while "Deshacer" lasts. Cuentas has them back already; this is only what is on the table.
 */
export function cardsOnTheTable<C extends { id: string; name: string }>(archived: C[], kept: C[]): C[] {
  const ids = new Set(archived.map((card) => card.id));
  return [...archived, ...kept.filter((card) => !ids.has(card.id))].sort((a, b) => a.name.localeCompare(b.name, 'es'));
}
