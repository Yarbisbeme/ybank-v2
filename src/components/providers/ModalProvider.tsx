'use client';

import {
  useAccounts,
  useCategories,
  useInstitutions,
  useProfile,
  useTags,
} from '@/hooks/useCatalogs';
import { defaultSourceAccountId } from '@/lib/default-source';
import { useCardInFocusStore } from '@/store/useCardInFocusStore';
import { useTranslations } from 'next-intl';
import { useModalStore } from '@/store/useModalStore';
import { useInboxStore } from '@/store/useInboxStore';
import { useRetryInboundEmail } from '@/hooks/useIngestion';
import AccountFormWrapper from '@/components/accounts/AccountFormWrapper';
import TransactionModalWrapper from '@/components/Transactions/TransactionModalWrapper';
import { useEffect, useState } from 'react';
import { Sheet, SheetPresence } from '@/components/organisms';
import { SHEET_MOTION_MS } from '@/components/organisms/sheet-motion';
import { toast } from '@/components/atoms';
import type { CurrencyCode, EditCreateAccount, Institution, ModalState } from '@/types';

/** What the provider still draws: the open modal, or the one that is sinking away after closing. */
interface ShownModal {
  type: ModalState['type'];
  payload: ModalState['payload'];
  open: boolean;
  /** Bumps on each fresh open, so a form opened again while the last one sinks starts clean. */
  session: number;
}

/** A new account filled from a bank email: its bank, digits and currency. The balance is the person's. */
function accountFromEmail(
  prefill: { institutionId: string; last4: string | null; currency: string; asCard?: boolean },
  institutions: Institution[],
): EditCreateAccount {
  const institution = institutions.find((i) => i.id === prefill.institutionId) ?? null;
  return {
    name: '',
    type: 'savings',
    currency: prefill.currency as CurrencyCode,
    current_balance: 0,
    initial_balance: 0,
    // A debit card's digits are not the account's number: they go on its card (initialDebitLast4).
    last_4_digits: prefill.asCard ? '' : (prefill.last4 ?? ''),
    institution,
    institution_id: institution?.id ?? null,
    is_active: true,
    include_in_net_worth: true,
  } as EditCreateAccount;
}

export default function ModalProvider() {
  const { isOpen, type, payload, closeModal } = useModalStore();
  const t = useTranslations('accountForm');
  const tInbox = useTranslations('inbox.missingAccount');
  const { data: institutions = [] } = useInstitutions();
  const { data: accounts = [] } = useAccounts();
  const { data: tags = [] } = useTags();
  const { data: categoriesTree = [] } = useCategories();
  const retryEmail = useRetryInboundEmail();
  const { data: profile } = useProfile();
  const cardInFocus = useCardInFocusStore((s) => s.accountId);

  // The store forgets the modal the moment it closes; the provider keeps drawing it a little
  // longer so its sheet can sink away instead of vanishing.
  const [shown, setShown] = useState<ShownModal | null>(null);
  if (isOpen && (shown === null || !shown.open || shown.type !== type || shown.payload !== payload)) {
    setShown({
      type,
      payload,
      open: true,
      session: shown?.open ? shown.session : (shown?.session ?? 0) + 1,
    });
  } else if (!isOpen && shown?.open) {
    setShown({ ...shown, open: false });
  }
  useEffect(() => {
    if (!shown || shown.open) return;
    const timer = window.setTimeout(() => setShown(null), SHEET_MOTION_MS + 50);
    return () => window.clearTimeout(timer);
  }, [shown]);

  if (!shown) {
    return null;
  }

  const shownType = shown.type;
  const shownPayload = shown.payload;
  const retryEmailId = shownType === 'account' ? shownPayload?.retryEmailId ?? null : null;
  const reviewEmailId = shownType === 'transaction' ? shownPayload?.reviewEmailId ?? null : null;
  // A receipt in the Buzón opened this form: saved or not, closing it goes back to the Buzón,
  // so the next receipt is one tap away instead of a trip back to the bell.
  const closeTransaction = () => {
    closeModal();
    if (reviewEmailId) useInboxStore.getState().reopenAt(reviewEmailId);
  };
  const onAccountSaved = () => {
    closeModal();
    if (!retryEmailId) return;
    // The new account exists: the email that named it is read again and recorded there.
    retryEmail.mutate(retryEmailId, {
      onSuccess: () => toast.success(tInbox('recording')),
      onError: (error) => toast.error(error.message),
    });
  };

  return (
    <SheetPresence open={isOpen}>
      {shownType === 'transaction' ? (
        <TransactionModalWrapper
          key={`${shown.session}-${shownPayload?.transactionId}-${shownPayload?.forceEditMode}-${shownPayload?.editSchedule?.id ?? ''}`}
          transactionId={shownPayload?.transactionId}
          defaultAccountId={defaultSourceAccountId({
            requested: shownPayload?.accountId,
            inFocus: cardInFocus,
            primary: profile?.primary_account_id,
            accounts,
            transactionId: shownPayload?.transactionId,
            hasInitialData: Boolean(shownPayload?.initialData),
            reviewEmailId: shownPayload?.reviewEmailId,
          })}
          initialData={shownPayload?.initialData}
          forceEditMode={shownPayload?.forceEditMode}
          reviewEmailId={shownPayload?.reviewEmailId}
          editSchedule={shownPayload?.editSchedule ?? null}
          accounts={accounts}
          tags={tags}
          categoriesTree={categoriesTree}
          onClose={closeTransaction}
        />
      ) : null}

      <Sheet
        open={shownType === 'account'}
        onClose={closeModal}
        title={shownPayload?.accountId ? t('titleEdit') : t('titleNew')}
        size="lg"
      >
        {shownType === 'account' ? (
          <AccountFormWrapper
            institutions={institutions}
            onSuccess={onAccountSaved}
            initialTab={shownPayload?.accountTab ?? null}
            initialDebitLast4={
              !shownPayload?.accountId && shownPayload?.accountPrefill?.asCard ? shownPayload.accountPrefill.last4 : null
            }
            initialData={
              shownPayload?.accountId
                ? accounts.find((acc) => acc.id === shownPayload.accountId)
                : shownPayload?.accountPrefill
                  ? accountFromEmail(shownPayload.accountPrefill, institutions)
                  : undefined
            }
          />
        ) : null}
      </Sheet>
    </SheetPresence>
  );
}
