'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import type { Account, CategoryTree, Tag, TransactionFormData } from '@/types';
import type { ScheduleRule } from '@/lib/schedules';
import { getTransactionById } from '@/lib/actions/transactions';
import { Skeleton } from '@/components/atoms';
import { Sheet } from '@/components/organisms';
import TransactionDetailView from './TransactionDetailView';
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

/** Modal host switching between loading skeleton, split detail view, and transaction form. */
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
  const [fetchedState, setFetchedState] = useState<{
    id: string;
    data: TransactionFormData | null;
  } | null>(null);
  const [isForcedEdit, setIsForcedEdit] = useState(forceEditMode);

  useEffect(() => {
    if (passedInitialData || !transactionId) {
      return;
    }

    let cancelled = false;
    getTransactionById(transactionId)
      .then((res) => {
        if (!cancelled) {
          setFetchedState({
            id: transactionId,
            data: (res as TransactionFormData | null) ?? null,
          });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setFetchedState({ id: transactionId, data: null });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [transactionId, passedInitialData]);

  const data: TransactionFormData | null =
    (editSchedule ? scheduleFormData(editSchedule) : null) ??
    passedInitialData ??
    (fetchedState && fetchedState.id === transactionId ? fetchedState.data : null);
  const isLoading =
    !passedInitialData &&
    Boolean(transactionId) &&
    fetchedState?.id !== transactionId;

  const flatCategories = categoriesTree.flatMap((c) => [
    c,
    ...(c.subcategories ?? []),
  ]);

  const hasSplitItems =
    Boolean(data?.items && data.items.length > 0) && !isForcedEdit;

  const title = editSchedule
    ? t('repeat.editTitle')
    : isLoading
    ? t('titles.loading')
    : reviewEmailId
      ? t('titles.fromEmail')
      : !data
      ? paying
        ? tPay('title')
        : t('titles.new')
      : hasSplitItems
        ? t('titles.detail')
        : t('titles.edit');

  return (
    <Sheet open onClose={onClose} title={title} size="lg">
      {isLoading ? (
        <div className="flex flex-col gap-3 py-4">
          <Skeleton variant="tile" label={t('loading')} />
          <Skeleton variant="panel" />
          <Skeleton variant="tile" />
        </div>
      ) : hasSplitItems && data ? (
        <TransactionDetailView
          transaction={data}
          accounts={accounts}
          tags={tags}
          onEditRequest={() => setIsForcedEdit(true)}
        />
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
