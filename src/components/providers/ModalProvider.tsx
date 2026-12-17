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
import { Sheet } from '@/components/organisms';
import { toast } from '@/components/atoms';
import type { CurrencyCode, EditCreateAccount, Institution } from '@/types';

/** A new account filled from a bank email: its bank, digits and currency. The balance is the person's. */
function accountFromEmail(
  prefill: { institutionId: string; last4: string | null; currency: string },
  institutions: Institution[],
): EditCreateAccount {
  const institution = institutions.find((i) => i.id === prefill.institutionId) ?? null;
  return {
    name: '',
    type: 'savings',
    currency: prefill.currency as CurrencyCode,
    current_balance: 0,
    initial_balance: 0,
    last_4_digits: prefill.last4 ?? '',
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

  if (!isOpen) {
    return null;
  }

  const retryEmailId = type === 'account' ? payload?.retryEmailId ?? null : null;
  const reviewEmailId = type === 'transaction' ? payload?.reviewEmailId ?? null : null;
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
    <>
      {type === 'transaction' ? (
        <TransactionModalWrapper
          key={`${payload?.transactionId}-${payload?.forceEditMode}-${payload?.editSchedule?.id ?? ''}`}
          transactionId={payload?.transactionId}
          defaultAccountId={defaultSourceAccountId({
            requested: payload?.accountId,
            inFocus: cardInFocus,
            primary: profile?.primary_account_id,
            accounts,
            transactionId: payload?.transactionId,
            hasInitialData: Boolean(payload?.initialData),
            reviewEmailId: payload?.reviewEmailId,
          })}
          initialData={payload?.initialData}
          forceEditMode={payload?.forceEditMode}
          reviewEmailId={payload?.reviewEmailId}
          editSchedule={payload?.editSchedule ?? null}
          accounts={accounts}
          tags={tags}
          categoriesTree={categoriesTree}
          onClose={closeTransaction}
        />
      ) : null}

      <Sheet
        open={type === 'account'}
        onClose={closeModal}
        title={payload?.accountId ? t('titleEdit') : t('titleNew')}
        size="lg"
      >
        {type === 'account' ? (
          <AccountFormWrapper
            institutions={institutions}
            onSuccess={onAccountSaved}
            initialData={
              payload?.accountId
                ? accounts.find((acc) => acc.id === payload.accountId)
                : payload?.accountPrefill
                  ? accountFromEmail(payload.accountPrefill, institutions)
                  : undefined
            }
          />
        ) : null}
      </Sheet>
    </>
  );
}
