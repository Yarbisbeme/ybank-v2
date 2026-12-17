'use client';

import { useEffect, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Archive, Check, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import type {
  AccountType,
  CustomPattern,
  EditCreateAccount,
  Institution,
} from '@/types';
import { ACCOUNT_TYPES, cn } from '@/lib/utils';
import { useAccounts, useSaveAccount } from '@/hooks/useCatalogs';
import { useCreditCardSummaries } from '@/hooks/useMetrics';
import { useDigitAliases, useRemoveAccountCard, useSaveAccountCard } from '@/hooks/useIngestion';
import { useYBankStore } from '@/store/useYBankStore';
import { useCardContinuityStore } from '@/store/useCardContinuityStore';
import { useRefreshAccounts } from '@/hooks/useArchivedAccounts';
import { archiveAccount, reactivateAccount } from '@/lib/actions/accounts';
import { AchievementBadge, Button, Switch, TOUCH_AREA, formatMoney, toast as notice } from '@/components/atoms';
import { useCardUnlocks } from '@/hooks/useCardUnlocks';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import {
  canUseFreeColor,
  finishToSave,
  isFinishEarned,
  latestEarnedAt,
  newlyEarned,
  normalizeFreeHex,
  type CardUnlockKey,
  hexFromHueTone,
  hueToneFromHex,
} from '@/lib/card-unlocks';
import { availableCredit, cardDebt, previewCreditFace } from '@/lib/credit-card';
import { estimatedPrimaryDebt, linkableDollarCards } from '@/lib/dual-card-form';
import { accountFormFields } from '@/lib/account-form-fields';
import {
  debitCardChanged,
  debitCardOf,
  toDbNetwork,
  type DebitCard,
  type DebitCardView,
} from '@/lib/debit-card';
import {
  AmountInput,
  Field,
  SearchSelect,
  Segmented,
  TextInput,
  sanitizeAmountInput,
} from '@/components/molecules';
import {
  CARD_PALETTE,
  YCard,
  getAccountCardStyle,
  getCardBackgroundStyle,
  getCardHoloStyle,
  getCardTextTone,
  getCardTextureStyle,
  defaultPatternForType,
  hexToWash,
  mapDbPatternToCardShape,
  toDbCardStyle,
  type CardBase,
  type CardFinish,
  type CardNetwork,
  type CardColorKey,
} from '@/components/organisms';
import AccountDetailsPanel, { CreditDaysFields } from './AccountDetailsPanel';
import { AccountCardStack } from './AccountCardStack';
import { useTypeChangeMotion } from './useTypeChangeMotion';

type EditorTab = 'datos' | 'base' | 'color' | 'forma' | 'acabado';

const EDITOR_TABS: EditorTab[] = ['datos', 'base', 'color', 'forma', 'acabado'];

const BASE_OPTIONS: CardBase[] = ['plana', 'degradado', 'materia'];

const PATTERN_OPTIONS: CustomPattern[] = ['solid', 'geometric', 'dots', 'curve', 'waves', 'lines', 'mesh'];

const INTENSITY_OPTIONS: { value: 0 | 1 | 2; key: 'subtle' | 'medium' | 'strong' }[] = [
  { value: 0, key: 'subtle' },
  { value: 1, key: 'medium' },
  { value: 2, key: 'strong' },
];

const FINISH_OPTIONS: CardFinish[] = ['mate', 'metal', 'holo'];
/** When the person last looked at the finishes, for the one-time "Nuevo" (plan step 8). */
const UNLOCKS_SEEN_KEY = 'ybank.cardUnlocks.lastSeen';

function readUnlocksSeen(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(UNLOCKS_SEEN_KEY);
  } catch {
    return null;
  }
}

const NETWORK_OPTIONS: { value: CardNetwork; label: string }[] = [
  { value: 'VISA', label: 'VISA' },
  { value: 'Mastercard', label: 'Mastercard' },
  { value: '', label: '' }, // "None", worded by the catalog
];

const CURRENCY_OPTIONS: { value: 'DOP' | 'USD'; label: string }[] = [
  { value: 'DOP', label: 'DOP' },
  { value: 'USD', label: 'USD' },
];

const NO_DEBIT_VIEW: DebitCardView = { card: null, learned: [], history: [] };

/** MM/AA as it is typed: digits only, month clamped to 01-12. */
function formatExpiry(raw: string): string {
  let digits = raw.replace(/\D/g, '').slice(0, 4);
  if (digits.length >= 2) {
    const month = Math.min(Math.max(parseInt(digits.slice(0, 2), 10), 1), 12);
    digits = String(month).padStart(2, '0') + digits.slice(2);
  }
  return digits.length > 2 ? `${digits.slice(0, 2)}/${digits.slice(2)}` : digits;
}

const EXPIRY = /^(0[1-9]|1[0-2])\/\d{2}$/;

/** How long «Deshacer» lasts after archiving: as long as after reactivating (Cuentas archivadas). */
const ARCHIVE_UNDO_MS = 4000;

/** The hue slider's track: the wheel at the free color's middle tone. */
const HUE_TRACK = `linear-gradient(to right, ${[0, 60, 120, 180, 240, 300, 359]
  .map((hue) => hexFromHueTone(hue, 50))
  .join(', ')})`;

/** The discreet text action of the form (same look as "Desglosar recibo"). */
const TEXT_ACTION =
  'inline-flex items-center gap-1.5 self-start h-8 px-2 -mx-2 rounded-control small text-ink-2 hover:text-ink hover:bg-surface-sunk transition-colors duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2';

export interface AccountFormWrapperProps {
  initialData?: EditCreateAccount;
  institutions: Institution[];
  onSuccess?: () => void;
  /** Opens on this tab instead of Datos (an earned finish or colour to try). */
  initialTab?: 'acabado' | 'color' | null;
}

/** Five-tab YBank 2.0 card designer ("Datos · Base · Color · Forma · Acabado"). */
export default function AccountFormWrapper({
  initialData,
  institutions,
  onSuccess,
  initialTab = null,
}: AccountFormWrapperProps) {
  const isEditing = Boolean(initialData?.id);
  const t = useTranslations('accountForm');
  const [activeTab, setActiveTab] = useState<EditorTab>(initialTab ?? 'datos');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const { mutateAsync: saveAccount } = useSaveAccount();
  const markBorn = useCardContinuityStore((s) => s.markBorn);

  // Seeded from the stored account so editing starts from what was saved;
  // a new card gets the same defaults as the database columns.
  const [initialStyle] = useState(() => getAccountCardStyle(initialData ?? {}));
  const [cardBase, setCardBase] = useState<CardBase>(initialStyle.base);
  const [secondaryColor, setSecondaryColor] = useState<string>(
    initialStyle.secondaryColor ?? CARD_PALETTE.tinta,
  );
  const [shapeIntensity, setShapeIntensity] = useState<0 | 1 | 2>(
    initialStyle.shapeIntensity,
  );
  const [cardFinish, setCardFinish] = useState<CardFinish>(initialStyle.finish);
  // Finishes earned with achievements (plan step 8): one not earned is previewed, never saved.
  const { data: unlocks } = useCardUnlocks();
  // A finger has no hover: on touch screens the light shows while the card is held (useCardInspect).
  const coarsePointer = useMediaQuery('(pointer: coarse)');
  // Read once, so "Nuevo" stays during this visit after it is marked as seen.
  const [unlocksSeenAt] = useState<string | null>(readUnlocksSeen);
  const freshUnlocks = useMemo(() => newlyEarned(unlocks, unlocksSeenAt), [unlocks, unlocksSeenAt]);
  const [freeHexInput, setFreeHexInput] = useState('');
  const [showFreeHex, setShowFreeHex] = useState(false);
  const [network, setNetwork] = useState<CardNetwork>(initialStyle.network);

  const [accountData, setAccountData] = useState<EditCreateAccount>(() => {
    if (initialData) {
      return {
        ...initialData,
        include_in_net_worth: initialData.include_in_net_worth ?? true,
        color:
          initialData.color ||
          initialData.institution?.brand_color_primary ||
          CARD_PALETTE.tinta,
        custom_pattern:
          initialData.custom_pattern ||
          initialData.institution?.card_pattern ||
          defaultPatternForType(initialData.type),
        custom_text_theme:
          initialData.custom_text_theme ||
          initialData.institution?.text_theme ||
          'light',
      };
    }

    return {
      name: '',
      type: 'savings',
      currency: 'DOP',
      color: CARD_PALETTE.ultramar,
      custom_pattern: defaultPatternForType('savings'),
      custom_text_theme: 'light',
      current_balance: 0,
      initial_balance: 0,
      last_4_digits: '',
      institution: null,
      institution_id: null,
      is_active: true,
      include_in_net_worth: true,
    };
  });
  // The free color starts where the card's color is, so a nudge of a slider is a small change.
  // It reads accountData, so it must be declared after it.
  const [freeHueTone, setFreeHueTone] = useState(() => hueToneFromHex(accountData.color));

  const fields = accountFormFields(accountData.type);
  const motion = useTypeChangeMotion(accountData.type);

  const [balanceInput, setBalanceInput] = useState(() => {
    const val = Math.abs(Number(initialData?.current_balance || 0));
    return val === 0 ? '' : String(val);
  });
  // Credit cards are edited by what is left; the debt follows (available - limit). null means
  // untouched: the field shows the stored value and saving does not write the balance, so
  // saving only the style never creates an adjustment.
  const [availableText, setAvailableText] = useState<string | null>(null);

  // Dual-currency card (doc 09 §3.1, T4d): its dollar side lives inside it.
  const { data: allAccounts = [] } = useAccounts();
  const dollarSide = initialData?.id ? allAccounts.find((a) => a.linked_card_id === initialData.id) ?? null : null;
  const isDualPrimary = Boolean(dollarSide);
  const cardForSummary = useMemo(
    () => (isDualPrimary && initialData?.id ? allAccounts.filter((a) => a.id === initialData.id) : []),
    [isDualPrimary, initialData?.id, allAccounts],
  );
  const { summaries, faces: dualFaces } = useCreditCardSummaries(cardForSummary);
  const dualSummary = initialData?.id ? summaries.get(initialData.id) ?? null : null;
  const appRate = useYBankStore((s) => s.preferredRate?.rate ?? null);
  const [hasDollars, setHasDollars] = useState(false);
  const [dollarMode, setDollarMode] = useState<'create' | 'link'>('create');
  const [linkId, setLinkId] = useState('');
  const [debtText, setDebtText] = useState<string | null>(null);

  // Debit card (doc tarjetas-de-debito, fase 2): one per savings or checking account, optional.
  // undefined = untouched, the editor follows what is saved; null = none (removed or discarded).
  const { data: aliases = [] } = useDigitAliases();
  const debitView = useMemo(
    () => (accountData.id ? debitCardOf(aliases, accountData.id) : NO_DEBIT_VIEW),
    [aliases, accountData.id],
  );
  const [debitEdit, setDebitEdit] = useState<DebitCard | null | undefined>(undefined);
  const debit = fields.debitCard ? (debitEdit === undefined ? debitView.card : debitEdit) : null;
  const [slot, setSlot] = useState<'account' | 'debit'>('account');
  const onDebit = slot === 'debit' && debit !== null;
  const [debitErrors, setDebitErrors] = useState<{ last4?: string; expiry?: string }>({});
  const [triedSave, setTriedSave] = useState(false);
  const saveCard = useSaveAccountCard();
  const removeCard = useRemoveAccountCard();

  const handlePatch = (patch: Partial<EditCreateAccount>) => {
    setAccountData((prev) => ({ ...prev, ...patch }));
  };

  // What the person can change here, as it stands; compared with how it opened to tell whether
  // «Archivar» leaves changes unsaved (audit M12).
  const editableNow = JSON.stringify([accountData, cardBase, secondaryColor, shapeIntensity, cardFinish, network]);
  const [editableAtOpen] = useState(editableNow);
  const hasUnsavedChanges = editableNow !== editableAtOpen;

  const tArchived = useTranslations('accounts.archived');
  const refreshAccounts = useRefreshAccounts();
  const [isArchiving, setIsArchiving] = useState(false);
  const [archiveError, setArchiveError] = useState<string | null>(null);

  /**
   * «Archivar» (audit M12): archived at once, without saving what was changed here. The sheet goes
   * down, the card empties in the carousel and then leaves; «Deshacer» fills it again in its place.
   * Everything after the sheet closes runs outside this component, which is gone by then.
   */
  const handleArchive = async () => {
    const accountId = initialData?.id;
    if (!accountId || isArchiving) return;
    const name = initialData?.name ?? accountData.name;
    const unsaved = hasUnsavedChanges;
    setArchiveError(null);
    setIsArchiving(true);
    const response = await archiveAccount(accountId);
    if (!response.success) {
      setIsArchiving(false);
      setArchiveError(response.error);
      return;
    }
    const continuity = useCardContinuityStore.getState();
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // With reduced motion the card simply leaves; otherwise it keeps its place while it empties.
    if (reduceMotion) void refreshAccounts();
    else continuity.markArchiving(accountId, () => void refreshAccounts());

    const undo = async () => {
      continuity.clearArchiving(accountId);
      const back = await reactivateAccount(accountId);
      if (!back.success) {
        void refreshAccounts();
        notice.error(tArchived('undoArchiveFailed', { name }), { testId: 'account-archive-undo-failed' });
        return;
      }
      useCardContinuityStore.getState().markBorn(accountId);
      void refreshAccounts();
    };
    notice.success(tArchived(unsaved ? 'archivedUnsaved' : 'archivedNow', { name }), {
      testId: 'account-archived',
      duration: ARCHIVE_UNDO_MS,
      action: { label: tArchived('undo'), onClick: () => void undo() },
    });
    onSuccess?.();
  };

  // Looking at the finishes (or the colors, for the free color) marks what was earned as seen.
  useEffect(() => {
    if (activeTab !== 'acabado' && activeTab !== 'color') return;
    const latest = latestEarnedAt(unlocks);
    if (!latest) return;
    try {
      window.localStorage.setItem(UNLOCKS_SEEN_KEY, latest);
    } catch {
      // Private mode: "Nuevo" simply shows again next time.
    }
  }, [activeTab, unlocks]);

  const newBadge = (key: CardUnlockKey) =>
    freshUnlocks.includes(key) ? (
      <AchievementBadge label={t('finishes.new')} data-testid={`unlock-new-${key}`} />
    ) : null;

  const pickFreeColor = (hue: number, tone: number) => {
    setFreeHueTone({ hue, tone });
    const hex = hexFromHueTone(hue, tone);
    setFreeHexInput(hex);
    handlePatch({ color: hex, custom_text_theme: getCardTextTone(hex) });
  };

  const applyFreeHex = () => {
    const hex = normalizeFreeHex(freeHexInput);
    if (!hex) {
      toast.error(t('freeColor.invalid'), { testId: 'free-color-invalid' });
      return;
    }
    handlePatch({ color: hex, custom_text_theme: getCardTextTone(hex) });
  };

  // A new card follows its type's pattern until the person picks one themselves.
  const [patternChosen, setPatternChosen] = useState(Boolean(initialData));

  const handleTypeChange = (nextType: string) => {
    const typed = nextType as AccountType;
    const isPassive = typed === 'credit_card';
    const wasPassive = accountData.type === 'credit_card';

    const patch: Partial<EditCreateAccount> = { type: typed };
    if (!patternChosen) {
      patch.custom_pattern = defaultPatternForType(typed);
    }
    if (typed === 'cash') {
      patch.institution_id = null;
      patch.institution = null;
      patch.last_4_digits = null;
      patch.expiry_date = null;
    }
    if (isPassive !== wasPassive) {
      patch.current_balance = 0;
      patch.initial_balance = 0;
      setBalanceInput('');
      setAvailableText(null);
    }
    motion.capture();
    handlePatch(patch);
  };

  const handleBalanceChange = (raw: string) => {
    const sanitized = sanitizeAmountInput(raw);
    setBalanceInput(sanitized);
    const num = Number(sanitized) || 0;
    const signed = accountData.type === 'credit_card' ? -Math.abs(num) : num;
    handlePatch({ current_balance: signed, initial_balance: signed });
  };

  // Changing only the limit keeps the debt: what is left (while untouched) moves with it.
  const handleLimitChange = (raw: string) => {
    handlePatch({ credit_limit: Number(sanitizeAmountInput(raw)) || null });
  };

  const handleAvailableChange = (raw: string) => {
    setAvailableText(sanitizeAmountInput(raw));
  };

  const cardLimit = Number(accountData.credit_limit) || 0;
  const storedLimit = Number(initialData?.credit_limit) || 0;
  // What the field shows while untouched. A dual card's "available" includes its dollar debt,
  // so it comes from credit_card_summary (Postgres), like the card face.
  const defaultAvailable = isDualPrimary
    ? dualSummary && dualSummary.available !== null
      ? Number(dualSummary.available) + (cardLimit - storedLimit)
      : null
    : availableCredit(Number(initialData?.current_balance || 0), cardLimit);
  const shownAvailable = availableText ?? (defaultAvailable === null ? '' : String(defaultAvailable));
  // A dual card's preview shows both debts, like its face in Cuentas, and follows the edited field.
  const storedFace = initialData?.id ? dualFaces.get(initialData.id) ?? null : null;
  const previewFace =
    isDualPrimary && shownAvailable !== '' && defaultAvailable !== null
      ? previewCreditFace(storedFace, Number(shownAvailable), defaultAvailable - Number(shownAvailable))
      : storedFace;

  const dollarCurrency = accountData.currency === 'DOP' ? 'USD' : 'DOP';
  const withDollars = isDualPrimary || hasDollars;
  const linkable = isEditing ? linkableDollarCards(initialData?.id ?? null, accountData.currency, allAccounts) : [];
  const linking = !isDualPrimary && hasDollars && dollarMode === 'link';
  const storedDebt = dollarSide ? Math.max(0, -Number(dollarSide.current_balance || 0)) : 0;
  const shownDebt = debtText ?? (isDualPrimary ? String(storedDebt) : '');
  const primaryDebtHint = withDollars && !linking
    ? estimatedPrimaryDebt({
        limit: cardLimit,
        available: Number(shownAvailable) || 0,
        debtSecondary: Number(shownDebt) || 0,
        rate: appRate,
      })
    : null;

  const handleExpiryChange = (raw: string) => {
    handlePatch({ expiry_date: formatExpiry(raw) });
  };

  const patchDebit = (patch: Partial<DebitCard>) => {
    if (!debit) return;
    setDebitEdit({ ...debit, ...patch });
    setDebitErrors({});
  };

  // What Guardar still needs, each said under its own field once a save has tried (owner
  // 2026-12-17: errors under the field, never in a toast that leaves before it is read).
  const missing = {
    name: !accountData.name.trim(),
    institution:
      fields.institution === 'required' && !accountData.institution_id && !accountData.institution?.id,
    // The other-currency side of a dual card shares the main card's limit.
    limit:
      accountData.type === 'credit_card' && !accountData.linked_card_id && !(Number(accountData.credit_limit) > 0),
    link: linking && !linkId,
  };
  const firstMissing = missing.name
    ? 'acc-name'
    : missing.institution
      ? 'acc-institution'
      : missing.limit
        ? 'acc-credit-limit'
        : missing.link
          ? 'acc-link-card'
          : null;
  const fieldError = (key: keyof typeof missing, message: string) =>
    triedSave && missing[key] ? message : undefined;

  const selectSlot = (next: 'account' | 'debit') => {
    setSlot(next);
    setActiveTab('datos');
  };

  // A new card starts from what an account may still keep from before: its network and expiry
  // (doc: those columns are not erased, the debit card uses them as its first value).
  const startDebit = (last4: string) => {
    setDebitEdit({ last4, network: initialStyle.network, expiry: accountData.expiry_date ?? '' });
    setDebitErrors({});
    selectSlot('debit');
  };

  const handleRemoveDebit = () => {
    const saved = debitView.card;
    setDebitEdit(null);
    setDebitErrors({});
    selectSlot('account');
    if (!saved || !accountData.id) return;
    const accountId = accountData.id;
    removeCard.mutate(accountId, {
      onSuccess: () =>
        toast(t('debit.removed', { last4: saved.last4 }), {
          testId: 'debit-card-removed',
          action: {
            label: t('debit.undo'),
            onClick: () =>
              saveCard.mutate(
                { accountId, last4: saved.last4, network: toDbNetwork(saved.network), expiry: saved.expiry || null },
                {
                  onSuccess: () => setDebitEdit(undefined),
                  onError: (e) => toast.error(e.message),
                },
              ),
          },
        }),
      onError: (e) => {
        setDebitEdit(undefined);
        toast.error(e.message);
      },
    });
  };

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    if (isSubmitting) {
      return;
    }

    if (firstMissing) {
      setTriedSave(true);
      selectSlot('account');
      // The Datos tab may only mount on this render, so the field gets its focus after it.
      requestAnimationFrame(() => document.getElementById(firstMissing)?.focus());
      return;
    }

    const cardToSave = debit && debitCardChanged(debit, debitView.card) ? debit : null;
    if (cardToSave) {
      const errors = {
        last4: /^\d{4}$/.test(cardToSave.last4) ? undefined : t('debit.last4Required'),
        expiry: !cardToSave.expiry || EXPIRY.test(cardToSave.expiry) ? undefined : t('debit.expiryInvalid'),
      };
      if (errors.last4 || errors.expiry) {
        setDebitErrors(errors);
        selectSlot('debit');
        return;
      }
    }
    const cardArgs = cardToSave
      ? { last4: cardToSave.last4, network: toDbNetwork(cardToSave.network), expiry: cardToSave.expiry || null }
      : null;
    const notifyPending = (pending: number) => {
      if (pending > 0) toast(t('debit.pending', { count: pending }), { testId: 'debit-pending-emails' });
    };

    const isCard = accountData.type === 'credit_card';
    // Editing writes a balance only when its field was edited (see availableText).
    const availableToSend =
      isCard && (isEditing ? availableText !== null : shownAvailable !== '')
        ? Number(shownAvailable)
        : undefined;
    const debtToSend =
      isCard && withDollars && !linking && (isEditing && isDualPrimary ? debtText !== null : true)
        ? Number(shownDebt) || 0
        : undefined;

    // A field the type does not show is not saved with it. An account that already had an expiry
    // or a network keeps them (its debit card may use them): editing just leaves them out.
    const style = toDbCardStyle(
      {
        base: cardBase,
        secondaryColor,
        shapeIntensity,
        finish: finishToSave(cardFinish, initialStyle.finish, unlocks),
        network,
      },
      { isCash: accountData.type === 'cash' },
    );
    const { network: styleNetwork, ...styleRest } = style;

    setIsSubmitting(true);
    try {
      // The card first when editing: if its digits are taken, the error shows on its field and
      // nothing is saved.
      if (cardArgs && accountData.id) {
        try {
          notifyPending(await saveCard.mutateAsync({ accountId: accountData.id, ...cardArgs }));
        } catch (error) {
          setDebitErrors({ last4: error instanceof Error ? error.message : t('errors.save') });
          selectSlot('debit');
          return;
        }
      }

      const payload = {
        id: accountData.id,
        name: accountData.name,
        type: accountData.type,
        currency: accountData.currency,
        initial_balance: accountData.initial_balance ?? 0,
        current_balance: accountData.current_balance ?? 0,
        institution_id:
          fields.institution === 'none'
            ? null
            : accountData.institution_id || accountData.institution?.id || null,
        last_4_digits: fields.digits === 'none' ? undefined : accountData.last_4_digits || undefined,
        credit_limit: fields.credit ? accountData.credit_limit || undefined : undefined,
        available_balance: availableToSend,
        ...(isCard && hasDollars && !isDualPrimary
          ? { dollar_side: linking ? { mode: 'link' as const, account_id: linkId } : { mode: 'create' as const } }
          : {}),
        ...(debtToSend !== undefined ? { debt_secondary: debtToSend } : {}),
        ...(isCard && withDollars && appRate ? { usd_rate: appRate } : {}),
        is_active: accountData.is_active ?? true,
        include_in_net_worth: accountData.include_in_net_worth ?? true,
        color: accountData.color,
        custom_pattern: accountData.custom_pattern,
        custom_text_theme: accountData.custom_text_theme,
        expiry_date: fields.expiry ? accountData.expiry_date || undefined : undefined,
        cutoff_day: fields.credit ? accountData.cutoff_day || undefined : undefined,
        payoff_day: fields.credit ? accountData.payoff_day || undefined : undefined,
        ...styleRest,
        ...(fields.network ? { network: styleNetwork } : isEditing ? {} : { network: null }),
      };

      const saved = await saveAccount(payload);
      if (!payload.id && payload.is_active) markBorn(saved.data.id);

      // A new account gets its card once it exists.
      if (cardArgs && !accountData.id) {
        try {
          notifyPending(await saveCard.mutateAsync({ accountId: saved.data.id, ...cardArgs }));
        } catch (error) {
          toast.error(t('debit.cardFailed', { message: error instanceof Error ? error.message : t('errors.save') }));
        }
      }
      onSuccess?.();
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : t('errors.save');
      toast.error(message);
    } finally {
      setIsSubmitting(false);
    }
  };

  const typeOptions = ACCOUNT_TYPES.map((item) => ({
    id: item.id,
    label: t(`types.${item.id}`),
  }));

  const institutionOptions = institutions.map((inst) => ({
    id: inst.id,
    label: inst.name,
  }));

  const isCash = accountData.type === 'cash';
  const finishStatus = (fin: CardFinish): string => {
    if (fin === 'mate') return t('finishes.mate.status');
    if (isFinishEarned(fin, unlocks)) return t('finishes.earned');
    if (fin === initialStyle.finish) return t('finishes.kept');
    const progress = unlocks?.progress;
    if (fin === 'metal') {
      return t('finishes.metal.status', {
        done: progress?.steps ?? 0,
        total: progress?.steps_total ?? 4,
      });
    }
    return progress?.goal_set ? t('finishes.holo.status') : t('finishes.holo.statusNoGoal');
  };
  const finishLocked = (fin: CardFinish) =>
    !isFinishEarned(fin, unlocks) && fin !== initialStyle.finish;
  const stageHint =
    cardFinish !== 'mate'
      ? finishLocked(cardFinish)
        ? t('finishes.previewOnly', { status: finishStatus(cardFinish) })
        : finishStatus(cardFinish)
      : cardBase === 'plana'
        ? t('stage.flat')
        : coarsePointer
          ? t('stage.press')
          : t('stage.hover');

  const cardLook = {
    bankName: accountData.institution?.name,
    bankLogoUrl: accountData.institution?.logo_url,
    base: cardBase,
    color: accountData.color,
    secondaryColor,
    shape: mapDbPatternToCardShape(accountData.custom_pattern),
    shapeIntensity,
    finish: cardFinish,
  };
  const accountCard = (inspectable: boolean) => (
    <YCard
      name={accountData.name || t('newCard')}
      balance={accountData.current_balance}
      creditLimit={accountData.credit_limit}
      currency={accountData.currency}
      accountType={accountData.type}
      last4={isCash ? '0000' : accountData.last_4_digits}
      // An account has no network: the logo belongs to a card (doc tarjetas-de-debito).
      network={fields.network ? network : ''}
      {...cardLook}
      creditFace={previewFace}
      inspectable={inspectable}
    />
  );

  // Digits the account or the card answered to before ("Antes terminaba en…").
  const historyLine = debitView.history.length > 0 ? (
    <p className="small text-ink-2" data-testid="digits-history">
      {t('debit.history', { digits: debitView.history.map((d) => `•••• ${d}`).join(', ') })}
    </p>
  ) : null;

  const renewLine = (now: string, before: string | null | undefined) =>
    before && /^\d{4}$/.test(before) && /^\d{4}$/.test(now) && now !== before ? (
      <p className="small text-ink-2" data-testid="digits-renew">
        {t('debit.renew', { last4: before })}
      </p>
    ) : null;

  const networkPicker = (value: CardNetwork, onPick: (n: CardNetwork) => void, testId: string) => (
    <div className="flex flex-col gap-1.5" data-testid={testId}>
      <span className="label text-ink-2">{t('network')}</span>
      <div className="grid grid-cols-3 gap-2">
        {NETWORK_OPTIONS.map((opt) => {
          const active = value === opt.value;
          return (
            <button
              key={opt.value || 'none'}
              type="button"
              aria-pressed={active}
              onClick={() => onPick(opt.value)}
              className={cn(
                'h-10 rounded-control border small transition-colors duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2',
                active
                  ? 'border-ink bg-ink text-canvas'
                  : 'border-line-strong bg-surface text-ink hover:bg-surface-sunk',
              )}
            >
              {opt.value === '' ? t('networkNone') : opt.label}
            </button>
          );
        })}
      </div>
    </div>
  );

  return (
          <form onSubmit={handleSave} className="flex flex-col gap-5">
            <div
              style={{ backgroundColor: hexToWash(accountData.color, 0.14) }}
              className="rounded-panel p-5 flex flex-col items-center gap-3 transition-colors duration-250"
            >
              {debit ? (
                <AccountCardStack
                  label={t('debit.stack')}
                  activeIndex={onDebit ? 1 : 0}
                  onSelect={(i) => selectSlot(i === 1 ? 'debit' : 'account')}
                  slots={[
                    {
                      id: 'account',
                      label: t('debit.accountTab', { name: accountData.name || t('newCard') }),
                      card: accountCard(false),
                    },
                    {
                      id: 'debit',
                      label: debit.last4 ? t('debit.cardTab', { last4: debit.last4 }) : t('debit.newCardTab'),
                      card: (
                        <YCard
                          name={accountData.name || t('newCard')}
                          balance={0}
                          currency={accountData.currency}
                          accountType={accountData.type}
                          last4={debit.last4}
                          network={debit.network}
                          {...cardLook}
                          debitCard={{ expiry: debit.expiry }}
                        />
                      ),
                    },
                  ]}
                />
              ) : (
                <>
                  <div
                    className="max-w-sm w-full"
                    data-testid="account-form-preview"
                    data-face={previewFace?.kind ?? 'balance'}
                    data-color={accountData.color}
                    data-text-tone={accountData.custom_text_theme ?? undefined}
                  >
                    {accountCard(true)}
                  </div>
                  <p className="small text-ink-2 text-center" data-testid="card-stage-hint">{stageHint}</p>
                </>
              )}
            </div>

                  {onDebit ? null : (
                  <div
                    role="tablist"
                    aria-label={t('tabsLabel')}
                    className="flex items-center gap-1 overflow-x-auto border-b border-line pb-2.5"
                  >
                    {EDITOR_TABS.map((tab) => {
                      const selected = activeTab === tab;
                      return (
                        <button
                          key={tab}
                          type="button"
                          role="tab"
                          data-testid={`editor-tab-${tab}`}
                          aria-selected={selected}
                          onClick={() => setActiveTab(tab)}
                          className={cn(
                            'h-8.5 px-3.5 rounded-control small whitespace-nowrap transition-colors duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2',
                            selected
                              ? 'bg-ink text-canvas'
                              : 'text-ink-2 hover:bg-surface-sunk hover:text-ink',
                          )}
                        >
                          {t(`tabs.${tab}`)}
                        </button>
                      );
                    })}
                  </div>
                  )}

                  {onDebit && debit ? (
                    <div className="flex flex-col gap-5" data-testid="debit-card-panel">
                      <div className="flex flex-col gap-0.5">
                        <p className="title-s text-ink">{t('debit.title')}</p>
                        <p className="small text-ink-2">
                          {t('debit.hint', { account: accountData.name || t('newCard') })}
                        </p>
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <div className="grid grid-cols-2 gap-3">
                          <Field label={t('debit.last4')} htmlFor="acc-debit-last4" error={debitErrors.last4}>
                            <TextInput
                              id="acc-debit-last4"
                              inputMode="numeric"
                              maxLength={4}
                              placeholder="4288"
                              value={debit.last4}
                              invalid={Boolean(debitErrors.last4)}
                              onChange={(e) => patchDebit({ last4: e.target.value.replace(/\D/g, '') })}
                            />
                          </Field>
                          <Field label={t('expiry')} htmlFor="acc-debit-expiry" optional error={debitErrors.expiry}>
                            <TextInput
                              id="acc-debit-expiry"
                              inputMode="numeric"
                              maxLength={5}
                              placeholder={t('expiryPlaceholder')}
                              value={debit.expiry}
                              invalid={Boolean(debitErrors.expiry)}
                              onChange={(e) => patchDebit({ expiry: formatExpiry(e.target.value) })}
                            />
                          </Field>
                        </div>
                        {renewLine(debit.last4, debitView.card?.last4)}
                        {historyLine}
                      </div>
                      {networkPicker(debit.network, (n) => patchDebit({ network: n }), 'debit-network')}
                      <button
                        type="button"
                        data-testid="debit-card-remove"
                        onClick={handleRemoveDebit}
                        className={TEXT_ACTION}
                      >
                        <Trash2 size={14} strokeWidth={2} />
                        {debitView.card ? t('debit.remove') : t('debit.discard')}
                      </button>
                    </div>
                  ) : null}

                  {activeTab === 'datos' && !onDebit ? (
                    <div ref={motion.ref} className="flex flex-col gap-5">
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <Field label={t('name')} htmlFor="acc-name" required error={fieldError('name', t('errors.name'))}>
                          <TextInput
                            id="acc-name"
                            invalid={Boolean(fieldError('name', t('errors.name')))}
                            value={accountData.name}
                            placeholder={t('namePlaceholder')}
                            onChange={(e) => handlePatch({ name: e.target.value })}
                          />
                        </Field>

                        <Field label={t('type')} htmlFor="acc-type" required>
                          <SearchSelect
                            id="acc-type"
                            options={typeOptions}
                            value={accountData.type}
                            onChange={handleTypeChange}
                            placeholder={t('typePlaceholder')}
                          />
                        </Field>

                        {fields.institution !== 'none' ? (
                          <div data-motion-id="institution">
                            <Field
                              label={t('institution')}
                              htmlFor="acc-institution"
                              required={fields.institution === 'required'}
                              optional={fields.institution === 'optional'}
                              error={fieldError('institution', t('errors.institution'))}
                            >
                              <SearchSelect
                                id="acc-institution"
                                options={institutionOptions}
                                value={accountData.institution_id || accountData.institution?.id || ''}
                                onChange={(instId) => {
                                  const chosen = institutions.find((i) => i.id === instId) ?? null;
                                  handlePatch({
                                    institution_id: instId,
                                    institution: chosen,
                                  });
                                }}
                                placeholder={t('institutionPlaceholder')}
                              />
                            </Field>
                          </div>
                        ) : null}

                        <Field label={t('currency')} htmlFor="acc-currency">
                          <Segmented<'DOP' | 'USD'>
                            aria-label={t('currencyAria')}
                            // A dual card keeps its currencies (the link requires them distinct).
                            options={CURRENCY_OPTIONS.map((o) => ({ ...o, disabled: isDualPrimary && o.value !== accountData.currency }))}
                            value={accountData.currency}
                            onChange={(currency) => handlePatch({ currency })}
                            fullWidth
                          />
                        </Field>

                        {fields.institution === 'optional' ? (
                          <p
                            data-motion-id="institution-hint"
                            data-testid="institution-optional-hint"
                            className="col-span-full -mt-2 small text-ink-2"
                          >
                            {t('institutionOptionalHint')}
                          </p>
                        ) : null}

                        {fields.credit && accountData.linked_card_id ? (
                          <p data-motion-id="linked-side" className="col-span-full small text-ink-2">
                            {t('linkedSide', { currency: accountData.currency })}
                          </p>
                        ) : fields.credit ? (
                          <>
                            <div data-motion-id="credit-limit">
                              <Field
                                label={t('creditLimit')}
                                htmlFor="acc-credit-limit"
                                error={fieldError('limit', t('errors.limit'))}
                              >
                                <AmountInput
                                  id="acc-credit-limit"
                                  currency={accountData.currency}
                                  value={accountData.credit_limit ? String(accountData.credit_limit) : ''}
                                  placeholder="0.00"
                                  onChange={handleLimitChange}
                                />
                              </Field>
                            </div>
                            <div data-motion-id="credit-available">
                              <Field label={t('available')} htmlFor="acc-available">
                                <AmountInput
                                  id="acc-available"
                                  currency={accountData.currency}
                                  value={shownAvailable}
                                  placeholder="0.00"
                                  onChange={handleAvailableChange}
                                />
                              </Field>
                            </div>

                            <div data-motion-id="credit-dollars" className="col-span-full flex flex-col gap-3">
                              <p
                                className="-mt-2 small text-ink-2 tabular-nums"
                                aria-live="polite"
                                data-testid="credit-debt-hint"
                                data-kind={
                                  cardLimit <= 0
                                    ? 'enter-limit'
                                    : withDollars && !linking
                                      ? primaryDebtHint !== null ? 'debt-at-rate' : 'debt-at-save'
                                      : linking ? 'debt-on-link' : 'debt'
                                }
                              >
                                {cardLimit <= 0
                                  ? t('hint.enterLimit')
                                  : withDollars && !linking
                                    ? primaryDebtHint !== null
                                      ? t('hint.debtAtRate', { amount: formatMoney(primaryDebtHint, { currency: accountData.currency }), rate: String(appRate) })
                                      : t('hint.debtAtSave')
                                    : linking
                                      ? t('hint.debtOnLink')
                                      : t('hint.debt', { amount: formatMoney(cardDebt((Number(shownAvailable) || 0) - cardLimit), { currency: accountData.currency }) })}
                              </p>

                              <div className="flex items-center justify-between gap-3">
                                <label htmlFor="acc-has-dollars" className="body text-ink">
                                  {t('hasDollars', { currency: dollarCurrency })}
                                </label>
                                <Switch
                                  id="acc-has-dollars"
                                  checked={withDollars}
                                  // A dual card stays dual: separating is not offered (owner, 2026-11-29).
                                  disabled={isDualPrimary}
                                  onCheckedChange={setHasDollars}
                                  aria-label={t('hasDollars', { currency: dollarCurrency })}
                                />
                              </div>

                              {withDollars && !isDualPrimary && linkable.length > 0 ? (
                                <Segmented<'create' | 'link'>
                                  aria-label={t('dollarSide')}
                                  size="sm"
                                  fullWidth
                                  value={dollarMode}
                                  onChange={setDollarMode}
                                  options={[
                                    { value: 'link', label: t('linkExisting') },
                                    { value: 'create', label: t('addNow') },
                                  ]}
                                />
                              ) : null}

                              {linking ? (
                                <Field
                                  label={t('linkCard', { currency: dollarCurrency })}
                                  htmlFor="acc-link-card"
                                  hint={t('linkCardHint')}
                                  error={fieldError('link', t('errors.linkCard', { currency: dollarCurrency }))}
                                >
                                  <SearchSelect
                                    id="acc-link-card"
                                    options={linkable.map((a) => ({
                                      id: a.id,
                                      label: a.name,
                                      subLabel: a.institution?.name ?? a.currency,
                                    }))}
                                    value={linkId}
                                    onChange={setLinkId}
                                    placeholder={t('chooseCard')}
                                  />
                                </Field>
                              ) : withDollars ? (
                                <Field label={t('debtIn', { currency: dollarCurrency })} htmlFor="acc-debt-secondary">
                                  <AmountInput
                                    id="acc-debt-secondary"
                                    currency={dollarCurrency}
                                    value={shownDebt}
                                    placeholder="0.00"
                                    onChange={(raw) => setDebtText(sanitizeAmountInput(raw))}
                                  />
                                </Field>
                              ) : null}
                            </div>
                          </>
                        ) : (
                          <div data-motion-id="balance">
                            <Field
                              label={isEditing ? t('balanceCurrent') : t('balanceInitial')}
                              htmlFor="acc-balance"
                            >
                              <AmountInput
                                id="acc-balance"
                                currency={accountData.currency}
                                value={balanceInput}
                                placeholder="0.00"
                                onChange={handleBalanceChange}
                              />
                            </Field>
                          </div>
                        )}

                        {fields.digits !== 'none' ? (
                          <div data-motion-id="last4">
                            <Field
                              label={fields.digits === 'account' ? t('last4Account') : t('last4')}
                              optional
                              htmlFor="acc-last4"
                            >
                              <TextInput
                                id="acc-last4"
                                inputMode="numeric"
                                maxLength={4}
                                value={accountData.last_4_digits || ''}
                                placeholder="4288"
                                onChange={(e) =>
                                  handlePatch({
                                    last_4_digits: e.target.value.replace(/\D/g, ''),
                                  })
                                }
                              />
                            </Field>
                          </div>
                        ) : null}

                        {fields.expiry ? (
                          <div data-motion-id="expiry">
                            <Field label={t('expiry')} htmlFor="acc-expiry" optional>
                              <TextInput
                                id="acc-expiry"
                                inputMode="numeric"
                                maxLength={5}
                                value={accountData.expiry_date || ''}
                                placeholder={t('expiryPlaceholder')}
                                onChange={(e) => handleExpiryChange(e.target.value)}
                              />
                            </Field>
                          </div>
                        ) : null}

                        {fields.credit ? (
                          <div data-motion-id="credit-card-extras" className="col-span-full flex flex-col gap-4">
                            {renewLine(accountData.last_4_digits || '', initialData?.last_4_digits) || historyLine ? (
                              <div className="-mt-2 flex flex-col gap-1.5">
                                {renewLine(accountData.last_4_digits || '', initialData?.last_4_digits)}
                                {historyLine}
                              </div>
                            ) : null}
                            {networkPicker(network, setNetwork, 'account-network')}
                            <CreditDaysFields data={accountData} onChange={handlePatch} />
                          </div>
                        ) : null}

                        {fields.debitCard && !debit ? (
                          <div data-motion-id="debit-add" className="col-span-full flex flex-col gap-1.5">
                            {debitView.learned.length > 0 ? (
                              <div
                                data-testid="debit-learned"
                                className="flex flex-wrap items-center justify-between gap-2 rounded-tile border border-line bg-surface-sunk px-3.5 py-2.5"
                              >
                                <span className="small text-ink">
                                  {t('debit.learned', { last4: debitView.learned[0] })}
                                </span>
                                <Button
                                  type="button"
                                  variant="secondary"
                                  size="sm"
                                  onClick={() => startDebit(debitView.learned[0])}
                                >
                                  {t('debit.adopt')}
                                </Button>
                              </div>
                            ) : null}
                            <button
                              type="button"
                              data-testid="debit-card-add"
                              onClick={() => startDebit('')}
                              className={TEXT_ACTION}
                            >
                              <Plus size={14} strokeWidth={2} />
                              {t('debit.add')}
                            </button>
                          </div>
                        ) : null}
                      </div>

                      {!accountData.linked_card_id ? (
                        <div className="flex items-center justify-between gap-3 rounded-tile border border-line bg-surface-sunk px-3.5 py-2.5">
                          <div>
                            <label
                              htmlFor="acc-include-in-net-worth"
                              className="body-strong text-ink cursor-pointer"
                            >
                              {t('netWorth')}
                            </label>
                            <p className="small text-ink-2">
                              {t('netWorthHint')}
                            </p>
                          </div>
                          <Switch
                            id="acc-include-in-net-worth"
                            checked={Boolean(accountData.include_in_net_worth ?? true)}
                            onCheckedChange={(checked) =>
                              handlePatch({ include_in_net_worth: checked })
                            }
                            aria-label={t('netWorth')}
                          />
                        </div>
                      ) : null}

                      <AccountDetailsPanel
                        data={accountData}
                        onChange={handlePatch}
                        isEditing={isEditing}
                      />
                    </div>
                  ) : null}

                  {activeTab === 'base' ? (
                    <div className="flex flex-col gap-3">
                      <p className="label text-ink-2">{t('baseTitle')}</p>
                      <div className="grid grid-cols-3 gap-2.5">
                        {BASE_OPTIONS.map((opt) => {
                          const selected = cardBase === opt;
                          return (
                            <button
                              key={opt}
                              type="button"
                              aria-pressed={selected}
                              onClick={() => setCardBase(opt)}
                              className={cn(
                                'flex h-24 flex-col items-center justify-center gap-2 rounded-tile bg-surface p-2 transition-colors duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2',
                                selected
                                  ? 'border-2 border-ink'
                                  : 'border border-line hover:border-line-strong',
                              )}
                            >
                              <span
                                style={getCardBackgroundStyle({
                                  base: opt,
                                  color: accountData.color,
                                  secondaryColor,
                                })}
                                className={cn(
                                  'h-9 w-14 rounded-control',
                                  opt === 'materia' && 'y2-card-materia-shadow',
                                )}
                              />
                              <span className="label text-ink">{t(`bases.${opt}.label`)}</span>
                            </button>
                          );
                        })}
                      </div>
                      <p className="small text-ink-2">
                        {cardBase === 'materia' && coarsePointer
                          ? t('bases.materia.hintTouch')
                          : t(`bases.${cardBase}.hint`)}
                      </p>
                    </div>
                  ) : null}

                  {activeTab === 'color' ? (
                    <div className="flex flex-col gap-4">
                      <div className="flex flex-col gap-2">
                        <span className="label text-ink-2">{t('mainColor')}</span>
                        <div className="grid grid-cols-6 gap-2.5">
                          {Object.entries(CARD_PALETTE).map(([key, hex]) => {
                            const isSelected =
                              accountData.color.toLowerCase() === hex.toLowerCase();
                            const isDarkInk = getCardTextTone(hex) === 'dark';

                            return (
                              <button
                                key={key}
                                type="button"
                                aria-label={t('colorAria', { name: t(`colors.${key as CardColorKey}`) })}
                                aria-pressed={isSelected}
                                style={{ backgroundColor: hex }}
                                onClick={() =>
                                  handlePatch({
                                    color: hex,
                                    custom_text_theme: getCardTextTone(hex),
                                  })
                                }
                                className={cn(
                                  'aspect-square flex items-center justify-center rounded-control transition-transform duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2',
                                  isSelected
                                    ? 'border-2 border-ink scale-105'
                                    : 'border border-line-strong',
                                )}
                              >
                                {isSelected ? (
                                  <Check
                                    size={16}
                                    strokeWidth={2.5}
                                    className={isDarkInk ? 'text-lime-ink' : 'text-white'}
                                  />
                                ) : null}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* Free color, earned with achievements (plan step 8). */}
                      <div className="flex flex-col gap-2" data-testid="free-color">
                        <span className="flex items-center gap-2">
                          <span className="label text-ink-2">{t('freeColor.title')}</span>
                          {newBadge('free_color')}
                        </span>
                        {canUseFreeColor(unlocks) ? (
                          <div className="flex flex-col gap-3">
                            <label htmlFor="free-color-hue" className="flex flex-col gap-1.5">
                              <span className="small text-ink-2">{t('freeColor.hue')}</span>
                              <input
                                id="free-color-hue"
                                data-testid="free-color-hue"
                                type="range"
                                min={0}
                                max={359}
                                step={1}
                                value={freeHueTone.hue}
                                aria-valuetext={hexFromHueTone(freeHueTone.hue, freeHueTone.tone)}
                                onChange={(event) => pickFreeColor(Number(event.target.value), freeHueTone.tone)}
                                className="color-slider"
                                style={{ background: HUE_TRACK }}
                              />
                            </label>
                            <label htmlFor="free-color-tone" className="flex flex-col gap-1.5">
                              <span className="small text-ink-2">{t('freeColor.tone')}</span>
                              <input
                                id="free-color-tone"
                                data-testid="free-color-tone"
                                type="range"
                                min={0}
                                max={100}
                                step={1}
                                value={freeHueTone.tone}
                                aria-valuetext={hexFromHueTone(freeHueTone.hue, freeHueTone.tone)}
                                onChange={(event) => pickFreeColor(freeHueTone.hue, Number(event.target.value))}
                                className="color-slider"
                                style={{
                                  background: `linear-gradient(to right, ${hexFromHueTone(freeHueTone.hue, 0)}, ${hexFromHueTone(freeHueTone.hue, 50)}, ${hexFromHueTone(freeHueTone.hue, 100)})`,
                                }}
                              />
                            </label>
                            <button
                              type="button"
                              data-testid="free-color-hex-toggle"
                              aria-expanded={showFreeHex}
                              aria-controls="free-color-hex"
                              onClick={() => setShowFreeHex((shown) => !shown)}
                              className={cn(
                                'relative self-start small text-ink-2 underline underline-offset-4 rounded-control px-1 -mx-1 py-1 hover:text-ink focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2',
                                TOUCH_AREA,
                              )}
                            >
                              {t('freeColor.writeCode')}
                            </button>
                            {/* Opens by growing, not by appearing (motion rule). */}
                            <div
                              id="free-color-hex"
                              inert={!showFreeHex}
                              className={cn(
                                'grid transition-[grid-template-rows] duration-250 ease-standard motion-reduce:transition-none',
                                showFreeHex ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]',
                              )}
                            >
                              <div className="min-h-0 overflow-hidden -m-1 p-1">
                                <div className="flex items-end gap-2.5">
                                  <Field label={t('freeColor.label')} htmlFor="free-color-input" className="flex-1">
                                    <TextInput
                                      id="free-color-input"
                                      value={freeHexInput}
                                      placeholder="#2b6f6a"
                                      autoComplete="off"
                                      spellCheck={false}
                                      maxLength={7}
                                      onChange={(event) => setFreeHexInput(event.target.value)}
                                      onKeyDown={(event) => {
                                        if (event.key === 'Enter') {
                                          event.preventDefault();
                                          applyFreeHex();
                                        }
                                      }}
                                      className="font-mono"
                                    />
                                  </Field>
                                  <span
                                    aria-hidden="true"
                                    className="h-10 w-10 shrink-0 rounded-control border border-line-strong"
                                    style={{ backgroundColor: normalizeFreeHex(freeHexInput) ?? accountData.color }}
                                  />
                                  <Button variant="secondary" onClick={applyFreeHex} data-testid="free-color-apply">
                                    {t('freeColor.apply')}
                                  </Button>
                                </div>
                              </div>
                            </div>
                          </div>
                        ) : (
                          <p className="small text-ink-2" data-testid="free-color-locked">
                            {t('freeColor.locked', {
                              done: unlocks?.progress.email_movements ?? 0,
                              total: unlocks?.progress.email_movements_needed ?? 20,
                            })}
                          </p>
                        )}
                      </div>

                          {cardBase === 'degradado' ? (
                            <div className="flex flex-col gap-2">
                              <span className="label text-ink-2">{t('secondColor')}</span>
                              <div className="grid grid-cols-6 gap-2.5">
                                {Object.entries(CARD_PALETTE).map(([key, hex]) => {
                                  const isSelected =
                                    secondaryColor.toLowerCase() === hex.toLowerCase();
                                  const isDarkInk = getCardTextTone(hex) === 'dark';

                                  return (
                                    <button
                                      key={`sec-${key}`}
                                      type="button"
                                      aria-label={t('secondColorAria', { name: t(`colors.${key as CardColorKey}`) })}
                                      aria-pressed={isSelected}
                                      style={{ backgroundColor: hex }}
                                      onClick={() => setSecondaryColor(hex)}
                                      className={cn(
                                        'aspect-square flex items-center justify-center rounded-control transition-transform duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2',
                                        isSelected
                                          ? 'border-2 border-ink scale-105'
                                          : 'border border-line-strong',
                                      )}
                                    >
                                      {isSelected ? (
                                        <Check
                                          size={16}
                                          strokeWidth={2.5}
                                          className={isDarkInk ? 'text-lime-ink' : 'text-white'}
                                        />
                                      ) : null}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          ) : null}
                        </div>
      ) : null}

                        {activeTab === 'forma' ? (
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <span className="label text-ink-2">{t('patternTitle')}</span>
            <div className="grid grid-cols-4 gap-2">
              {PATTERN_OPTIONS.map((pattern) => {
                const active = accountData.custom_pattern === pattern;
                return (
                  <button
                    key={pattern}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setPatternChosen(true);
                      handlePatch({ custom_pattern: pattern });
                    }}
                    className={cn(
                      'h-16 rounded-tile bg-surface label transition-colors duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2',
                      active
                        ? 'border-2 border-ink text-ink'
                        : 'border border-line text-ink-2 hover:text-ink',
                    )}
                  >
                    {t(`patterns.${pattern}`)}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <span className="label text-ink-2">{t('intensity')}</span>
            <div className="grid grid-cols-3 gap-2">
              {INTENSITY_OPTIONS.map((lvl) => {
                const active = shapeIntensity === lvl.value;
                return (
                  <button
                    key={lvl.key}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setShapeIntensity(lvl.value)}
                    className={cn(
                      'h-10 rounded-control border small transition-colors duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2',
                      active
                        ? 'border-ink bg-ink text-canvas'
                        : 'border-line-strong bg-surface text-ink hover:bg-surface-sunk',
                    )}
                  >
                    {t(`intensities.${lvl.key}`)}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
                  ) : null}

                    {activeTab === 'acabado' ? (
                      <div className="flex flex-col gap-2.5">
                        <p className="label text-ink-2">{t('finishTitle')}</p>
                        {FINISH_OPTIONS.map((fin) => {
                          const active = cardFinish === fin;
                          const swatchStyle =
                            fin === 'holo'
                              ? getCardHoloStyle(35, 30)
                              : {
                                ...getCardBackgroundStyle({
                                  base: cardBase,
                                  color: accountData.color,
                                  secondaryColor,
                                  finish: fin,
                                }),
                                ...getCardTextureStyle(fin),
                              };

                          const locked = finishLocked(fin);
                          return (
                            <button
                              key={fin}
                              type="button"
                              aria-pressed={active}
                              data-testid={`finish-${fin}`}
                              data-locked={locked ? 'true' : 'false'}
                              onClick={() => setCardFinish(fin)}
                              className={cn(
                                'flex items-center gap-3 rounded-tile bg-surface p-3 text-left transition-colors duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2',
                                active
                                  ? 'border-2 border-ink'
                                  : 'border border-line hover:border-line-strong',
                              )}
                            >
                              <span
                                style={swatchStyle}
                                className="h-8 w-12 shrink-0 rounded-control border border-line"
                              />
                              <div className="flex flex-1 flex-col gap-0.5 min-w-0">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="flex items-center gap-2 min-w-0">
                                    <span className="body-strong text-ink">{t(`finishes.${fin}.label`)}</span>
                                    {fin !== 'mate' ? newBadge(fin) : null}
                                  </span>
                                  <span
                                    data-testid={`finish-status-${fin}`}
                                    className={cn(
                                      'small text-right',
                                      locked ? 'text-ink-2' : 'text-credit',
                                    )}
                                  >
                                    {finishStatus(fin)}
                                  </span>
                                </div>
                              </div>
                            </button>
                          );
                        })}
                        {finishLocked(cardFinish) ? (
                          <p className="small text-ink-2" data-testid="finish-preview-note">
                            {t('finishes.previewNote', {
                              kept: t(`finishes.${initialStyle.finish}.label`),
                            })}
                          </p>
                        ) : null}
                      </div>
                    ) : null}

                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-4 border-t border-line pt-4">
                    {isEditing && accountData.is_active !== false ? (
                      <div className="flex flex-col gap-1.5">
                        <Button
                          type="button"
                          variant="ghost"
                          leftIcon={<Archive size={16} strokeWidth={2} aria-hidden />}
                          loading={isArchiving}
                          loadingLabel={t('archiving')}
                          disabled={isSubmitting}
                          data-testid="account-archive"
                          onClick={() => void handleArchive()}
                          className="self-start"
                        >
                          {t('archive')}
                        </Button>
                        {archiveError ? (
                          <p role="alert" data-testid="account-archive-error" className="small text-debit">
                            {archiveError}
                          </p>
                        ) : null}
                      </div>
                    ) : null}

                    <Button
                      type="submit"
                      variant="primary"
                      size="lg"
                      loading={isSubmitting}
                      loadingLabel={t('saving')}
                      disabled={isArchiving}
                      className={isEditing ? 'sm:w-56' : 'w-full'}
                    >
                      {isEditing ? t('saveChanges') : t('create')}
                    </Button>
                  </div>
                </form>
                );
}
