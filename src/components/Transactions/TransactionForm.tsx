'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { SplitSquareHorizontal, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import type { Account, BaseItem, Category, Tag, TransactionFormData } from '@/types';
import {
  useDeleteTransaction,
  useSaveTag,
  useSaveTransaction,
} from '@/hooks/useCatalogs';
import { useQueryClient } from '@tanstack/react-query';
import { useConfirmInboundEmail } from '@/hooks/useIngestion';
import { errorTestId } from '@/i18n/use-error-text';
import { isArrivalNotice } from '@/lib/inbox-matches';
import { ingestionKeys } from '@/lib/ingestion-keys';
import type { ReviewRow } from '@/lib/review-queue';
import { useInboxStore } from '@/store/useInboxStore';
import { Button, Expand, Skeleton, formatMoney, type CurrencyCode } from '@/components/atoms';
import { useCreditCardCycle, useCreditCardSummaries, useTransferTaxRate } from '@/hooks/useMetrics';
import { useYBankStore } from '@/store/useYBankStore';
import { visibleCards } from '@/lib/credit-card';
import {
  initialPayChoice,
  payChoiceForAmount,
  payOptions,
  type PayChoice,
} from '@/lib/card-payment';
import { PayOptions } from '@/components/accounts/PayOptions';
import { resolveCardHex } from '@/components/organisms/y-card';
import {
  accountForSide,
  arrivingAmount,
  cardSideOf,
  sidesOf,
  type CardSideKey,
} from '@/lib/card-currency';
import {
  AmountInput,
  DatePicker,
  Field,
  SearchSelect,
  Segmented,
  TagInput,
  TextInput,
} from '@/components/molecules';
import ExpenseSplitSection from './ExpenseSplitSection';
import { sourceAmountForDestination, transferSourceAmount } from '@/lib/transfer-amount';
import { useIsOnline } from '@/hooks/useIsOnline';
import { useSaveSchedule, useScheduleNextDates } from '@/hooks/useSchedules';
import {
  defaultDueMode,
  defaultMonthDay,
  defaultWeekdays,
  repeatProblem,
  repeatRule,
  toggleWeekday,
  type DueMode,
  type RepeatFrequency,
  type RepeatState,
} from '@/lib/schedule-form';
import { RepeatSection } from './RepeatSection';
import { sumParts, type ScheduleRule } from '@/lib/schedules';

type TxFormType = 'expense' | 'income' | 'transfer';

export interface TransactionFormProps {
  accounts: Account[];
  tags: Tag[];
  categories: Category[];
  initialData?: TransactionFormData | null;
  defaultAccountId?: string | null;
  /** Bank email being confirmed (review queue): saving records it with confirm_inbound_email. */
  reviewEmailId?: string | null;
  /** A scheduled rule being changed: the form starts from it and saves the rule (save_schedule). */
  schedule?: ScheduleRule | null;
  onSuccess: () => void;
  /** Tells the sheet when the movement became a card payment, so its title says so. */
  onPayingChange?: (paying: boolean) => void;
}

const TX_TYPES: TxFormType[] = ['expense', 'income', 'transfer'];

function toLocalIso(day: Date): string {
  const y = day.getFullYear();
  const m = String(day.getMonth() + 1).padStart(2, '0');
  const d = String(day.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getSafeType(rawType?: string): TxFormType {
  const t = String(rawType || '').toLowerCase().trim();
  if (t === 'ingreso' || t === 'income') {
    return 'income';
  }
  if (t === 'transferencia' || t === 'transfer') {
    return 'transfer';
  }
  return 'expense';
}

function extractInitialTagIds(
  rawTags: TransactionFormData['tags'],
): string[] {
  if (!Array.isArray(rawTags)) {
    return [];
  }
  const ids: string[] = [];
  for (const entry of rawTags) {
    if (typeof entry === 'string') {
      ids.push(entry);
    } else if (entry?.tag?.id) {
      ids.push(entry.tag.id);
    }
  }
  return ids;
}

/** Create/edit transaction form composed from YBank 2.0 molecules with inline delete confirmation. */
export default function TransactionForm({
  accounts,
  tags,
  categories,
  initialData,
  defaultAccountId,
  reviewEmailId = null,
  schedule = null,
  onSuccess,
  onPayingChange,
}: TransactionFormProps) {
  const isEditing = Boolean(initialData?.id);

  const t = useTranslations('movementForm');
  const tc = useTranslations('common');
  const tPay = useTranslations('pay');
  const tRepeat = useTranslations('movementForm.repeat');
  const { mutate: createTagOptimistic } = useSaveTag();
  const { mutate: saveTx, isPending: isSaving } = useSaveTransaction();
  const tAlready = useTranslations('inbox.already');
  const queryClient = useQueryClient();
  const { mutate: confirmEmail, isPending: isConfirming } = useConfirmInboundEmail();
  const isSubmitting = isSaving || isConfirming;
  // Nothing is queued offline yet (doc 01 A.3 needs an idempotent save first): the button says
  // so instead of spinning, and what was typed stays until the connection is back.
  const isOnline = useIsOnline();
  const { mutate: deleteTx, isPending: isDeleting } = useDeleteTransaction();

  const [type, setType] = useState<TxFormType>(getSafeType(initialData?.type));
  // Transfers are edited by what was sent before tax (see transferSourceAmount).
  const initialAmount = initialData ? transferSourceAmount(initialData) : undefined;

  const [amount, setAmount] = useState(
    initialAmount !== undefined ? String(initialAmount) : '',
  );
  // People pick the card, then its currency: a movement stored on the dollar side of a dual
  // card opens as that card with USD chosen (doc 09 §3.2).
  const initialSource = cardSideOf(initialData?.account_id || defaultAccountId || '', accounts);
  const [accountId, setAccountIdRaw] = useState(initialSource.cardId);
  const [accountSide, setAccountSide] = useState<CardSideKey>(initialSource.side);
  const [accountPicked, setAccountPicked] = useState(false);
  const setAccountId = (next: string) => {
    setAccountPicked(true);
    setAccountIdRaw(next);
    setAccountSide('primary');
  };
  // A new movement opened before the main account or the accounts arrived (a new device, or the
  // copy of another release thrown away) starts empty: the default fills «Cuenta» when it comes,
  // unless the person already picked one (CI 2026-12-16, e2e 70).
  const [seededFrom, setSeededFrom] = useState(defaultAccountId || '');
  if (!initialData && !accountPicked && !accountId && defaultAccountId && defaultAccountId !== seededFrom) {
    const next = cardSideOf(defaultAccountId, accounts);
    setSeededFrom(defaultAccountId);
    setAccountIdRaw(next.cardId);
    setAccountSide(next.side);
  }
  const [note, setNote] = useState(
    initialData?.description || initialData?.note || '',
  );
  const [categoryId, setCategoryId] = useState(initialData?.category_id || '');
  const initialDestination = cardSideOf(initialData?.transfer_to_account_id || '', accounts);
  const [destinationAccountId, setDestinationAccountIdRaw] = useState(initialDestination.cardId);
  const [destinationSide, setDestinationSide] = useState<CardSideKey>(initialDestination.side);
  const setDestinationAccountId = (next: string) => {
    setDestinationAccountIdRaw(next);
    setDestinationSide('primary');
  };

  // Rate for transfers between currencies (DOP per USD). null = untouched: shows the stored
  // one when editing, else the app's. Whatever is shown is what gets saved.
  const appRate = useYBankStore((s) => s.preferredRate?.rate ?? null);
  const [rateText, setRateText] = useState<string | null>(
    initialData?.exchange_rate ? String(initialData.exchange_rate) : null,
  );

  const [isSplit, setIsSplit] = useState(
    initialData?.type === 'expense' &&
    Boolean(initialData?.items && initialData.items.length > 0),
  );
  const [items, setItems] = useState<BaseItem[]>(() =>
    initialData?.type === 'expense' &&
      initialData?.items &&
      initialData.items.length > 0
      ? initialData.items.map((item) => ({
        ...item,
        _id: item._id ?? item.id ?? crypto.randomUUID(),
      }))
      : [
        {
          _id: crypto.randomUUID(),
          name: '',
          unit_price: '',
          quantity: 1,
          category_id: '',
        },
      ],
  );

  const [date, setDate] = useState(() => {
    if (initialData?.date) {
      return initialData.date.split('T')[0].split(' ')[0];
    }
    return toLocalIso(new Date());
  });

  // «Se repite» (docs/propuestas/movimientos-programados.md §2). The first date is the form's date.
  const [today] = useState(() => toLocalIso(new Date()));
  const [repeatFields, setRepeatFields] = useState<Omit<RepeatState, 'startsOn'>>(() =>
    schedule
      ? {
          frequency: schedule.frequency,
          weekdays: (schedule.weekdays ?? []) as RepeatState['weekdays'],
          monthDay: schedule.month_day ?? 0,
          endsOn: schedule.ends_on,
        }
      : { frequency: 'none', weekdays: [], monthDay: 0, endsOn: null },
  );
  const [chosenDueMode, setChosenDueMode] = useState<DueMode | null>(schedule?.mode ?? null);
  // One id per form: a retry after a lost answer saves the same rule, never a second one.
  const [scheduleClientId] = useState(() => crypto.randomUUID());
  const { mutate: saveRule, isPending: isSavingRule } = useSaveSchedule();

  const [availableTags, setAvailableTags] = useState<Tag[]>(tags);
  const [selectedTags, setSelectedTags] = useState<string[]>(() =>
    extractInitialTagIds(initialData?.tags),
  );
  const [isDeleteConfirmOpen, setIsDeleteConfirmOpen] = useState(false);
  // Set by the first Guardar that found something missing. From then on each missing piece says so
  // under its own field, and the message leaves as soon as the piece is filled in.
  const [triedSave, setTriedSave] = useState(false);
  const deleteConfirmRef = useRef<HTMLDivElement>(null);
  const cancelDeleteRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!isDeleteConfirmOpen) {
      return;
    }
    cancelDeleteRef.current?.focus({ preventScroll: true });
    const frame = window.requestAnimationFrame(() => {
      deleteConfirmRef.current?.scrollIntoView({ block: 'end' });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [isDeleteConfirmOpen]);

  const changeFrequency = (frequency: RepeatFrequency) => {
    setRepeatFields((prev) => ({
      ...prev,
      frequency,
      weekdays: frequency === prev.frequency ? prev.weekdays : defaultWeekdays(frequency, date),
      monthDay: frequency === 'monthly' && prev.monthDay === 0 ? defaultMonthDay(date) : prev.monthDay,
    }));
  };

  const handleTypeChange = (nextType: TxFormType) => {
    setType(nextType);
    if (nextType !== 'expense') {
      setIsSplit(false);
    }
  };

  const sourceSides = sidesOf(accountId, accounts);
  const destinationSides = sidesOf(destinationAccountId, accounts);
  // The accounts the movement is really saved to.
  const sourceAccountId = accountForSide(accountId, accountSide, accounts);
  const targetAccountId = accountForSide(destinationAccountId, destinationSide, accounts);
  const selectedAccount = accounts.find((acc) => acc.id === sourceAccountId);
  const targetAccount = accounts.find((acc) => acc.id === targetAccountId);
  const activeCurrency = selectedAccount?.currency ?? 'DOP';

  const isTransfer = type === 'transfer';
  const crossCurrency = Boolean(
    isTransfer && selectedAccount && targetAccount && selectedAccount.currency !== targetAccount.currency,
  );
  const shownRate = rateText ?? (appRate ? String(appRate) : '');
  const rate = Number(shownRate) > 0 ? Number(shownRate) : null;
  // A new transfer to a credit card is a payment: the same choices, figures and save as «Pagar».
  const payCard =
    isTransfer && !isEditing && !reviewEmailId
      ? (accounts.find((acc) => acc.id === destinationAccountId && acc.type === 'credit_card') ?? null)
      : null;
  const paying = payCard !== null;
  // A rule repeats a movement: not an edit, an email to review or a card payment. A split expense
  // repeats with its items (approved «Regla con desglose»).
  const canRepeat = schedule !== null || (!isEditing && !reviewEmailId && !paying);
  const repeat: RepeatState = { ...repeatFields, startsOn: date };
  const repeating = canRepeat && repeat.frequency !== 'none';
  const dueMode: DueMode = chosenDueMode ?? defaultDueMode(selectedAccount?.type);
  const ruleProblem = repeating ? repeatProblem(repeat) : null;
  const { data: ruleDates } = useScheduleNextDates(repeating && !ruleProblem ? repeatRule(repeat) : null);
  // Without a cutoff day there is no cycle: only «Todo» can be offered.
  const hasCycle = payCard?.cutoff_day != null;
  const { data: cycle = null, isFetched: cycleFetched } = useCreditCardCycle(hasCycle ? payCard?.id : null);
  const { summaries, isLoaded: summaryLoaded } = useCreditCardSummaries(payCard ? [payCard] : []);
  const payCurrency = (targetAccount?.currency ?? 'DOP') as CurrencyCode;
  const options = payCard ? payOptions(destinationSide, cycle, summaries.get(payCard.id) ?? null) : [];
  const [payChoice, setPayChoice] = useState<PayChoice>('custom');
  // Restarts the figure's settle animation when a choice changes the amount.
  const [amountFlash, setAmountFlash] = useState(0);
  const fillAmount = (next: string) => {
    if (next === amount) return;
    setAmount(next);
    setAmountFlash((n) => n + 1);
  };
  // A split's total is the sum of its items (approved: everywhere). It is not typed: it follows
  // the items, with the same settle animation as any figure that changes.
  const splitting = type === 'expense' && isSplit;
  const itemsTotal = sumParts(items.map((item) => item.unit_price));
  const shownAmount = splitting ? (itemsTotal > 0 ? itemsTotal.toFixed(2) : '') : amount;
  const [flashedTotal, setFlashedTotal] = useState(itemsTotal);
  if (splitting && itemsTotal !== flashedTotal) {
    setFlashedTotal(itemsTotal);
    setAmountFlash((n) => n + 1);
  }
  const toggleSplit = () => {
    if (splitting) {
      // Closing keeps the total that was there.
      setAmount(shownAmount);
      setIsSplit(false);
      return;
    }
    // Opening: the first item starts with what was typed, so the total does not change.
    if (items.length === 1 && !String(items[0].unit_price ?? '').trim() && Number(amount) > 0) {
      setItems([{ ...items[0], unit_price: amount }]);
      setFlashedTotal(Number(amount));
    }
    setIsSplit(true);
  };
  // Choosing a card (or its other currency) opens on «Al corte», as «Pagar» does. Coming back to
  // the card already chosen keeps what is there.
  const presetKey =
    payCard && (!hasCycle || cycleFetched) && summaryLoaded ? `${payCard.id}:${destinationSide}` : null;
  const [presetFor, setPresetFor] = useState<string | null>(null);
  if (presetKey && presetKey !== presetFor) {
    setPresetFor(presetKey);
    const first = initialPayChoice(options);
    const preset = options.find((o) => o.option === first)?.amount;
    if (preset) {
      setPayChoice(first);
      fillAmount(String(preset));
    } else {
      setPayChoice(payChoiceForAmount(options, amount));
    }
  }
  const choosePayOption = (next: PayChoice) => {
    setPayChoice(next);
    const preset = options.find((o) => o.option === next)?.amount;
    if (preset) fillAmount(String(preset));
  };
  useEffect(() => {
    onPayingChange?.(paying);
  }, [paying, onPayingChange]);

  // Paying, the amount is what reaches the card; the server derives what leaves.
  const leaves =
    paying && crossCurrency && rate !== null && Number(amount) > 0 && selectedAccount && targetAccount
      ? sourceAmountForDestination(Number(amount), rate, selectedAccount.currency, targetAccount.currency)
      : null;
  const arriving =
    !paying && crossCurrency && rate !== null && Number(amount) > 0 && selectedAccount && targetAccount
      ? arrivingAmount(Number(amount), rate, selectedAccount.currency, targetAccount.currency)
      : null;
  const { data: taxRate, isSuccess: taxKnown, isPending: taxPending } = useTransferTaxRate(
    isTransfer && sourceAccountId ? sourceAccountId : null,
    isTransfer && targetAccountId ? targetAccountId : null,
  );
  // Both accounts chosen and the rule on its way: its line keeps its place so Fecha does not jump.
  const taxLoading = isTransfer && Boolean(sourceAccountId && targetAccountId) && taxPending;

  // A dual card is listed once; its dollar side is chosen with DOP | USD.
  const accountOptions = visibleCards(accounts).map((acc) => ({
    id: acc.id,
    label: acc.name,
    subLabel: acc.institution?.name || t('cash'),
    color: resolveCardHex(acc.color || acc.institution?.brand_color_primary),
  }));

  const activeCategories = categories.filter((c) => c.type === type);
  const categoryOptions = activeCategories.map((c) => {
    const parentName = c.parent_id
      ? activeCategories.find((p) => p.id === c.parent_id)?.name
      : undefined;
    return {
      id: c.id,
      label: c.name,
      subLabel: parentName ?? t('mainCategory'),
    };
  });

  const handleCustomTagCreate = (newTagName: string) => {
    createTagOptimistic(newTagName, {
      onSuccess: (response) => {
        const created = response.data as Tag | undefined;
        if (!created) {
          return;
        }
        setSelectedTags((prev) => [...prev, created.id]);
        setAvailableTags((prev) => [...prev, created]);
      },
    });
  };

  const splitError = !splitting
    ? null
    : items.some((item) => !(Number(String(item.unit_price ?? '').replace(/,/g, '')) > 0))
      ? t('errors.splitAmounts')
      : items.some((item) => !item.category_id)
        ? t('errors.splitCategories')
        : null;
  const rateMissing = crossCurrency && rate === null;

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (isSubmitting || !isOnline) {
      return;
    }

    if (splitError) {
      setTriedSave(true);
      document.querySelector<HTMLElement>('[data-testid="form-split"] input')?.focus();
      return;
    }

    if (repeating) {
      submitRule();
      return;
    }

    if (rateMissing) {
      setTriedSave(true);
      document.getElementById('tx-rate')?.focus();
      return;
    }

    const payload: Record<string, unknown> = {
      id: initialData?.id,
      type,
      accountId: sourceAccountId || null,
      date,
      note,
      tagIds: selectedTags,
      amount: parseFloat(shownAmount) || 0,
    };

    if (type === 'transfer') {
      payload.destinationAccountId = targetAccountId || null;
      if (crossCurrency && rate !== null) {
        payload.exchangeRate = rate;
      }
      if (payCard) {
        // Saved like «Pagar»: what arrives, and the amount only for the optimistic row.
        payload.destinationAmount = Number(amount) || 0;
        payload.amount = leaves ?? (Number(amount) || 0);
        if (!note.trim()) {
          payload.note = tPay('note', { name: payCard.name });
        }
      }
      payload.categoryId = null;
      payload.items = [];
    } else {
      payload.destinationAccountId = null;
      payload.categoryId = splitting ? null : categoryId || null;
      payload.items =
        splitting
          ? items.map((item) => {
            const price = parseFloat(String(item.unit_price)) || 0;
            const qty = Number(item.quantity) || 1;
            return {
              ...item,
              unit_price: price,
              quantity: qty,
              total_price: price * qty,
            };
          })
          : [];
    }

    if (reviewEmailId) {
      confirmEmail(
        { emailId: reviewEmailId, payload },
        {
          onSuccess: () => {
            toast.success(t('savedFromEmail'));
            onSuccess();
          },
          // The form stays open with what was typed (e.g. already resolved on another device).
          onError: (error) => {
            if ((error as { code?: string }).code !== 'db.already_recorded') {
              toast.error(error.message);
              return;
            }
            // Already there: they can look at it, or save again to record this one apart.
            const inbox = useInboxStore.getState();
            inbox.markAnother(reviewEmailId);
            toast.error(error.message, {
              testId: errorTestId(error),
              description: tAlready('saveAgain'),
              action: {
                label: tAlready('see'),
                onClick: () => {
                  const notice = queryClient
                    .getQueryData<ReviewRow[]>(ingestionKeys.pending)
                    ?.find((row) => row.id === reviewEmailId);
                  const arrived = type === 'transfer' && isArrivalNotice(notice);
                  inbox.askAgain(reviewEmailId, (arrived ? targetAccountId : sourceAccountId) || null);
                  onSuccess();
                  inbox.openInbox();
                },
              },
            });
          },
        },
      );
      return;
    }
    saveTx(payload, { onSuccess: () => onSuccess() });
  };

  // The rule, not one movement: the bank rate of each day is applied when it is recorded.
  function submitRule() {
    if (ruleProblem || isSavingRule) {
      return;
    }
    const recordsToday = dueMode === 'auto' && ruleDates?.[0] === today;
    saveRule(
      {
        id: schedule?.id,
        clientId: scheduleClientId,
        type,
        amount: parseFloat(shownAmount) || 0,
        accountId: sourceAccountId || '',
        destinationAccountId: type === 'transfer' ? targetAccountId || null : null,
        categoryId: type === 'transfer' || splitting ? null : categoryId || null,
        items: splitting
          ? items.map((item) => ({
              name: item.name ?? '',
              categoryId: item.category_id ?? '',
              amount: parseFloat(String(item.unit_price ?? '').replace(/,/g, '')) || 0,
            }))
          : [],
        note,
        tagIds: selectedTags,
        mode: dueMode,
        frequency: repeat.frequency as Exclude<RepeatFrequency, 'none'>,
        weekdays: repeat.frequency === 'daily' || repeat.frequency === 'weekly' ? repeat.weekdays : null,
        monthDay: repeat.frequency === 'monthly' ? repeat.monthDay : null,
        startsOn: repeat.startsOn,
        endsOn: repeat.endsOn,
      },
      {
        onSuccess: () => {
          toast.success(tRepeat(schedule ? 'updated' : recordsToday ? 'savedToday' : 'saved'));
          onSuccess();
        },
        // Everything typed stays; the person can try again from the toast or the button.
        onError: (error) =>
          toast.error(tRepeat('notSaved'), {
            description: error.message,
            action: { label: tRepeat('retry'), onClick: submitRule },
          }),
      },
    );
  }

  const handleConfirmDelete = () => {
    if (!initialData?.id) {
      return;
    }
    deleteTx(initialData.id, {
      onSuccess: () => {
        setIsDeleteConfirmOpen(false);
        onSuccess();
      },
    });
  };

  return (
    <>
      <form id="tx-form" onSubmit={handleSubmit} className="flex flex-col gap-5">
        <Segmented<TxFormType>
          data-testid="tx-type"
          aria-label={t('typeLabel')}
          options={TX_TYPES.map((value) => ({ value, label: t(`types.${value}`), testId: `tx-type-${value}` }))}
          value={type}
          onChange={handleTypeChange}
          fullWidth
        />

        <Field
          label={splitting ? t('amountSplit') : t('amount')}
          htmlFor="tx-amount"
          required
        >
          <div
            key={amountFlash}
            data-testid="tx-amount-figure"
            data-changed={amountFlash > 0 || undefined}
            className={amountFlash ? 'y2-value-change' : undefined}
          >
            <AmountInput
              id="tx-amount"
              variant="hero"
              currency={paying ? payCurrency : activeCurrency}
              value={shownAmount}
              disabled={splitting}
              placeholder="0.00"
              onChange={(next) => {
                setAmount(next);
                if (paying) setPayChoice(payChoiceForAmount(options, next));
              }}
            />
          </div>
        </Field>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Field
            label={type === 'transfer' ? t('sourceAccount') : t('account')}
            htmlFor="tx-account"
            required
          >
            <SearchSelect
              id="tx-account"
              options={accountOptions}
              value={accountId}
              onChange={setAccountId}
              placeholder={t('chooseAccount')}
            />
            {sourceSides.length > 1 ? (
              <Segmented<CardSideKey>
                aria-label={t('accountCurrency')}
                size="sm"
                fullWidth
                className="mt-2"
                value={accountSide}
                onChange={setAccountSide}
                options={sourceSides.map((s) => ({ value: s.side, label: s.currency }))}
              />
            ) : null}
          </Field>

          {type === 'transfer' ? (
            <Field label={t('destination')} htmlFor="tx-destination" required>
              <SearchSelect
                id="tx-destination"
                options={accountOptions.filter((acc) => acc.id !== accountId)}
                value={destinationAccountId}
                onChange={setDestinationAccountId}
                placeholder={t('chooseDestination')}
              />
              {destinationSides.length > 1 ? (
                <Segmented<CardSideKey>
                  data-testid="tx-destination-side"
                  aria-label={t('destinationCurrency')}
                  size="sm"
                  fullWidth
                  className="mt-2"
                  value={destinationSide}
                  onChange={setDestinationSide}
                  options={destinationSides.map((s) => ({ value: s.side, label: s.currency }))}
                />
              ) : null}
              {paying ? (
                <PayOptions
                  data-testid="tx-pay-options"
                  className="mt-2"
                  options={options}
                  value={payChoice}
                  onChange={choosePayOption}
                />
              ) : null}
            </Field>
          ) : (
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="tx-category" className="label text-ink-2">
                  {t('category')}
                </label>
                {type === 'expense' ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    data-testid="tx-split-toggle"
                    data-state={splitting ? 'on' : 'off'}
                    leftIcon={<SplitSquareHorizontal size={14} strokeWidth={2} />}
                    onClick={toggleSplit}
                    // -my-1: the 24 px button overflows the 16 px label row instead of making it
                    // taller, so «Categoría» starts level with «Cuenta» on desktop.
                    className="h-6 -my-1 px-2 text-ink-2 hover:text-ink"
                  >
                    {isSplit ? t('closeSplit') : t('split')}
                  </Button>
                ) : null}
              </div>

              {!isSplit ? (
                <SearchSelect
                  id="tx-category"
                  options={categoryOptions}
                  value={categoryId}
                  onChange={setCategoryId}
                  placeholder={t('searchCategory')}
                />
              ) : (
                <div
                  className="flex h-10 items-center rounded-control border border-line bg-surface-sunk px-3 small text-ink-2"
                  data-testid="split-categories-notice"
                >
                  {t('splitCategoriesBelow')}
                </div>
              )}
            </div>
          )}

          {crossCurrency ? (
            <Field
              label={t('rate')}
              htmlFor="tx-rate"
              hint={t('rateHint')}
              error={triedSave && rateMissing ? t('errors.rate') : undefined}
              required
              className="md:col-span-2"
            >
              <TextInput
                id="tx-rate"
                inputMode="decimal"
                value={shownRate}
                invalid={rate === null}
                onChange={(e) => setRateText(e.target.value.replace(/[^\d.]/g, ''))}
              />
            </Field>
          ) : null}

          {isTransfer && (arriving !== null || leaves !== null || taxKnown || taxLoading) ? (
            <div className="md:col-span-2 flex flex-col gap-1 small text-ink-2" aria-live="polite">
              {arriving !== null && targetAccount ? (
                <span data-testid="transfer-arrives">
                  {t.rich('arrives', {
                    amount: formatMoney(arriving, { currency: targetAccount.currency as CurrencyCode }),
                    account: targetAccount.name,
                    strong: (chunks) => <strong className="text-ink font-semibold tabular-nums">{chunks}</strong>,
                  })}
                </span>
              ) : null}
              {leaves !== null && selectedAccount ? (
                <span data-testid="transfer-leaves">
                  {tPay.rich('leaves', {
                    amount: formatMoney(leaves, { currency: selectedAccount.currency as CurrencyCode }),
                    account: selectedAccount.name,
                    strong: (chunks) => <strong className="text-ink font-semibold tabular-nums">{chunks}</strong>,
                  })}
                </span>
              ) : null}
              {taxKnown ? (
                <span data-testid="transfer-tax" data-rate={taxRate ? (taxRate * 100).toFixed(2) : '0'}>
                  {taxRate ? t('taxRate', { rate: (taxRate * 100).toFixed(2) }) : t('noTax')}
                </span>
              ) : taxLoading ? (
                <span className="flex h-[18px] items-center" data-testid="transfer-tax-loading">
                  <Skeleton variant="line" className="h-3 w-52" />
                </span>
              ) : null}
            </div>
          ) : null}

          <Field label={repeating ? tRepeat('startsOn') : t('date')} htmlFor="tx-date">
            <DatePicker
              id="tx-date"
              mode="single"
              value={date}
              onChange={(next) => {
                if (next) {
                  setDate(next);
                }
              }}
            />
          </Field>

          <Field label={t('tags')} htmlFor="tx-tags" optional>
            <TagInput
              id="tx-tags"
              availableTags={availableTags}
              selectedTagIds={selectedTags}
              onChange={setSelectedTags}
              onCreateTag={handleCustomTagCreate}
            />
          </Field>

          <Field
            label={t('description')}
            htmlFor="tx-note"
            optional
            className="md:col-span-2"
          >
            <TextInput
              id="tx-note"
              value={note}
              placeholder={t('descriptionPlaceholder')}
              onChange={(e) => setNote(e.target.value)}
            />
          </Field>
        </div>

        {canRepeat ? (
          <RepeatSection
            repeat={repeat}
            dueMode={dueMode}
            today={today}
            allowNone={schedule === null}
            onFrequencyChange={changeFrequency}
            onToggleWeekday={(day) =>
              setRepeatFields((prev) => ({ ...prev, weekdays: toggleWeekday(prev.frequency, prev.weekdays, day) }))
            }
            onMonthDayChange={(monthDay) => setRepeatFields((prev) => ({ ...prev, monthDay }))}
            onEndsOnChange={(endsOn) => setRepeatFields((prev) => ({ ...prev, endsOn }))}
            onDueModeChange={setChosenDueMode}
          />
        ) : null}

        <Expand open={splitting} testId="form-split-reveal">
          <ExpenseSplitSection
            items={items}
            setItems={setItems}
            categoryOptions={categoryOptions}
            currency={activeCurrency}
          />
          {triedSave && splitError ? (
            <p role="alert" data-testid="form-split-error" className="small text-debit pt-2">
              {splitError}
            </p>
          ) : null}
        </Expand>

        {/* Stays on screen at the foot of the sheet while the form scrolls under it (owner 2026-12-17). */}
        <div
          data-testid="tx-form-actions"
          className="sticky bottom-0 z-10 -mx-5 border-t border-line bg-surface-raised px-5 pt-4 pb-4"
        >
          {isDeleteConfirmOpen ? (
            <div
              ref={deleteConfirmRef}
              role="group"
              aria-label={t('deleteMovement')}
              data-delete-confirm="true"
              className="flex flex-col gap-3"
            >
              <div>
                <p className="body-strong text-ink">{t('deleteMovement')}</p>
                <p className="small text-ink-2 mt-0.5">{t('deleteConfirm')}</p>
              </div>
              <div className="grid grid-cols-2 sm:flex sm:items-center sm:justify-end gap-2.5">
                <Button
                  ref={cancelDeleteRef}
                  type="button"
                  variant="secondary"
                  size="lg"
                  disabled={isDeleting}
                  onClick={() => setIsDeleteConfirmOpen(false)}
                >
                  {tc('cancel')}
                </Button>
                <Button
                  type="button"
                  variant="danger"
                  size="lg"
                  loading={isDeleting}
                  onClick={handleConfirmDelete}
                >
                  {t('delete')}
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-2.5">
              <Button
                data-testid="tx-submit"
                data-state={!isOnline ? 'offline' : isSubmitting ? 'saving' : 'ready'}
                data-action={isEditing ? 'save' : paying ? 'pay' : repeating ? 'repeat' : 'create'}
                type="submit"
                form="tx-form"
                variant="primary"
                size="lg"
                fullWidth
                loading={isSubmitting || isSavingRule}
                loadingLabel={t('saving')}
                disabled={isDeleting || !isOnline || ruleProblem !== null}
                aria-describedby={!isOnline ? 'tx-form-offline' : ruleProblem ? 'form-repeat-problem' : undefined}
              >
                {!isOnline
                  ? t('offline')
                  : isEditing
                    ? t('saveChanges')
                    : repeating
                      ? schedule
                        ? t('saveChanges')
                        : tRepeat('save')
                      : paying
                      ? Number(amount) > 0
                        ? tPay('payAmount', { amount: formatMoney(Number(amount), { currency: payCurrency }) })
                        : tPay('pay')
                      : t('create')}
              </Button>
              {isEditing ? (
                <button
                  type="button"
                  disabled={isSubmitting || isDeleting}
                  onClick={() => setIsDeleteConfirmOpen(true)}
                  className="inline-flex items-center justify-center gap-1.5 self-center small text-ink-2 hover:text-ink transition-colors cursor-pointer rounded-chip px-2 py-1 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
                >
                  <Trash2 size={14} strokeWidth={2} />
                  <span>{t('deleteMovement')}</span>
                </button>
              ) : null}
            </div>
          )}
          {!isOnline ? (
            <p id="tx-form-offline" data-testid="tx-form-offline" role="status" className="small text-ink-2 pt-2">
              {t('offlineHint')}
            </p>
          ) : null}
        </div>
      </form>
    </>
  );
}
