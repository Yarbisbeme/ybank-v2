'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useTheme } from '@teispace/next-themes';
import type { Account, CategoryTree, Tag, TransactionFormData } from '@/types';
import type { ScheduleRule } from '@/lib/schedules';
import { getTransactionById } from '@/lib/actions/transactions';
import { Button, Skeleton } from '@/components/atoms';
import { Sheet } from '@/components/organisms';
import { getCardWashAlpha, hexToWash } from '@/components/organisms/y-card';
import { cardSideOf } from '@/lib/card-currency';
import { InboundEmailView, ViewEmailProvider, useViewEmailState } from './InboundEmailView';
import MovementReceipt from './MovementReceipt';
import { movementOfRow, type MovementRow } from './movement-receipt';
import TransactionForm from './TransactionForm';

export interface TransactionModalWrapperProps {
  transactionId?: string | null;
  defaultAccountId?: string | null;
  initialData?: TransactionFormData | null;
  forceEditMode?: boolean;
  /** Confirming a bank email from the review queue: the form starts pre-filled from it. */
  reviewEmailId?: string | null;
  /** A scheduled rule to change: the form opens with it and saves the rule, not a movement. */
  editSchedule?: ScheduleRule | null;
  accounts: Account[];
  tags: Tag[];
  categoriesTree: CategoryTree[];
  onClose: () => void;
}

/** A rule as the form's starting values: a new movement (no id), dated on the rule's first day. */
function scheduleFormData(rule: ScheduleRule): TransactionFormData {
  return {
    type: rule.type,
    account_id: rule.account_id,
    transfer_to_account_id: rule.transfer_to_account_id,
    category_id: rule.category_id,
    description: rule.description,
    date: rule.starts_on,
    amount: rule.amount,
    tags: rule.tag_ids,
    // A split rule opens with its items, and its total is their sum.
    items: (rule.items ?? []).map((part) => ({
      _id: crypto.randomUUID(),
      name: part.name,
      unit_price: String(part.amount),
      quantity: 1,
      category_id: part.category_id ?? '',
    })),
  };
}

/**
 * A movement's sheet. One already recorded opens as its receipt, under the person's card; «Editar»
 * (or asking for the form) opens the form. New ones, bank emails and rules go straight to the form.
 */
export default function TransactionModalWrapper({
  transactionId,
  defaultAccountId,
  initialData: passedInitialData,
  forceEditMode = false,
  reviewEmailId = null,
  editSchedule = null,
  accounts,
  tags,
  categoriesTree,
  onClose,
}: TransactionModalWrapperProps) {
  const t = useTranslations('movementForm');
  const tPay = useTranslations('pay');
  // A new transfer to a credit card is a payment: the sheet is titled «Pagar tarjeta».
  const [paying, setPaying] = useState(false);
  const { resolvedTheme } = useTheme();
  const tc = useTranslations('common');
  const viewEmail = useViewEmailState();
  const [editing, setEditing] = useState(forceEditMode);
  const [attempt, setAttempt] = useState(0);
  const [fetched, setFetched] = useState<{ attempt: number; data: TransactionFormData | null } | null>(null);

  const row =
    transactionId && passedInitialData
      ? movementOfRow({ ...passedInitialData, id: transactionId } as MovementRow)
      : null;
  // Read whole when only its id is known, or when the row does not carry all of it.
  const fetchId = transactionId && !row?.whole ? transactionId : null;

  useEffect(() => {
    if (!fetchId) return;
    let cancelled = false;
    getTransactionById(fetchId)
      .then((res) => {
        if (!cancelled) setFetched({ attempt, data: (res as TransactionFormData | null) ?? null });
      })
      .catch(() => {
        if (!cancelled) setFetched({ attempt, data: null });
      });
    return () => {
      cancelled = true;
    };
  }, [fetchId, attempt]);

  const answer = fetched?.attempt === attempt ? fetched : null;
  const status = !fetchId || answer?.data ? 'ready' : answer ? 'failed' : 'loading';
  const movement: MovementRow | null = row
    ? answer?.data
      ? { ...row.movement, ...answer.data }
      : row.movement
    : ((answer?.data as MovementRow | null | undefined) ?? null);
  const data: TransactionFormData | null =
    (editSchedule ? scheduleFormData(editSchedule) : null) ?? (transactionId ? movement : (passedInitialData ?? null));

  const flatCategories = categoriesTree.flatMap((c) => [
    c,
    ...(c.subcategories ?? []),
  ]);

  if (transactionId && movement && !editing && !reviewEmailId) {
    const sourceId = cardSideOf(movement.account_id, accounts).cardId;
    const source = accounts.find((a) => a.id === sourceId);
    const color = source?.color || source?.institution?.brand_color_primary;
    const wash = color ? hexToWash(color, getCardWashAlpha(resolvedTheme === 'dark')) : 'transparent';
    const peeks = movement.type === 'transfer' && Boolean(movement.transfer_to_account_id) && !viewEmail.emailId;
    return (
      <Sheet
        key="receipt"
        open
        onClose={onClose}
        side="right"
        aria-label={movement.description || t('receipt.noDescription')}
        className="md:max-w-[460px]"
        bodyClassName={peeks ? 'pt-1 pb-0 md:px-10 md:pb-7' : 'pt-1 pb-6 md:px-10 md:pb-7'}
        panelStyle={{ background: `linear-gradient(${wash}, ${wash}), var(--canvas)` }}
      >
        <ViewEmailProvider value={viewEmail}>
          {viewEmail.emailId ? (
            <InboundEmailView emailId={viewEmail.emailId} backLabel={t('receipt.email')} />
          ) : null}
          {/* Kept mounted, so the link that opened the email gets its focus back. */}
          <div className={viewEmail.emailId ? 'hidden' : undefined}>
            <MovementReceipt
              movement={movement}
              accounts={accounts}
              tags={tags}
              categories={flatCategories}
              status={status}
              onRetry={() => setAttempt((n) => n + 1)}
              onEdit={() => setEditing(true)}
              onViewEmail={viewEmail.open}
            />
          </div>
        </ViewEmailProvider>
      </Sheet>
    );
  }

  const title = editSchedule
    ? t('repeat.editTitle')
    : status === 'loading'
      ? t('titles.loading')
      : reviewEmailId
        ? t('titles.fromEmail')
        : transactionId
          ? t('titles.edit')
          : paying
            ? tPay('title')
            : t('titles.new');

  return (
    // No bottom padding: the form's actions sit flush at the foot of the sheet.
    <Sheet key="form" open onClose={onClose} title={title} size="lg" bodyClassName="pb-0">
      {status === 'loading' ? (
        <div className="flex flex-col gap-3 py-4">
          <Skeleton variant="tile" label={t('loading')} />
          <Skeleton variant="panel" />
          <Skeleton variant="tile" />
        </div>
      ) : status === 'failed' ? (
        // Never the form: empty, it would record the same movement again as a new one.
        <div data-testid="movement-load-failed" role="alert" className="flex flex-col items-start gap-3 py-4">
          <p className="body-strong text-ink">{t('receipt.loadFailed')}</p>
          <Button variant="secondary" size="sm" onClick={() => setAttempt((n) => n + 1)}>
            {tc('retry')}
          </Button>
        </div>
      ) : (
        <TransactionForm
          accounts={accounts}
          tags={tags}
          categories={flatCategories}
          initialData={data}
          defaultAccountId={defaultAccountId}
          reviewEmailId={reviewEmailId}
          schedule={editSchedule}
          onSuccess={onClose}
          onPayingChange={setPaying}
        />
      )}
    </Sheet>
  );
}
