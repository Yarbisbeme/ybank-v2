'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import type { Account, CategoryTree, Tag, TransactionFormData } from '@/types';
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
  accounts: Account[];
  tags: Tag[];
  categoriesTree: CategoryTree[];
  onClose: () => void;
}

/** Modal host switching between loading skeleton, split detail view, and transaction form. */
export default function TransactionModalWrapper({
  transactionId,
  defaultAccountId,
  initialData: passedInitialData,
  forceEditMode = false,
  reviewEmailId = null,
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

  const data =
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

  const title = isLoading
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
          onSuccess={onClose}
          onPayingChange={setPaying}
        />
      )}
    </Sheet>
  );
}
