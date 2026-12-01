'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useTheme } from '@teispace/next-themes';
import type { Account, CurrencyCode } from '@/types';
import { signOut } from '@/lib/actions/auth';
import {
  useAccounts,
  useProfile,
  useUpdateProfile,
  useUploadAvatar,
} from '@/hooks/useCatalogs';
import { useModalStore } from '@/store/useModalStore';
import { useYBankStore } from '@/store/useYBankStore';
import { useCurrencyPreference } from '@/hooks/useCurrencyPreference';
import { LICENSE_LABEL, SOURCE_CODE_LABEL, SOURCE_CODE_URL } from '@/shared/config/app';
import { cn } from '@/lib/utils';
import { Button, Money, Skeleton, formatMoney } from '@/components/atoms';
import {
  Field,
  Segmented,
  Tabs,
  TextInput,
  type TabOption,
} from '@/components/molecules';
import {
  startAppTour,
  type AppearancePreviewMode,
} from '@/components/organisms';
import { AppearanceTabPanel } from './AppearanceTabPanel';
import { BankEmailsTabPanel } from './BankEmailsTabPanel';
import { SettingsHero } from './SettingsHero';

type SettingsTabId = 'currency' | 'appearance' | 'goals' | 'emails' | 'profile';

interface ProfileRecord {
  id?: string;
  email?: string | null;
  full_name?: string | null;
  phone?: string | null;
  bio?: string | null;
  avatar_url?: string | null;
  currency_preference?: CurrencyCode | null;
  theme_preference?: AppearancePreviewMode | null;
  primary_account_id?: string | null;
  monthly_savings_goal?: number | string | null;
  language?: string | null;
}

interface ProfileDraftState {
  fullName?: string;
  phone?: string;
  bio?: string;
  language?: string;
  goalInput?: string;
}

const SETTINGS_TABS: TabOption<SettingsTabId>[] = [
  { value: 'currency', label: 'Moneda' },
  { value: 'appearance', label: 'Apariencia' },
  { value: 'goals', label: 'Metas' },
  { value: 'emails', label: 'Correos del banco' },
  { value: 'profile', label: 'Perfil' },
];

const LANGUAGE_OPTIONS: { value: string; label: string }[] = [
  { value: 'es', label: 'Español (DO)' },
  { value: 'en', label: 'English (US)' },
];

/** Tabbed YBank 2.0 Settings studio replacing stacked cards with flush hero wash and live previews. */
export default function PreferencesSection() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { theme: activeNextTheme, setTheme } = useTheme();
  const openModal = useModalStore((state) => state.openModal);
  const { preferredRate, updateRateContext } = useYBankStore();
  // One main currency for the whole app (same as Inicio's switch), saved in the profile.
  const { currency: activeCurrency, setCurrency: setCurrencyPreference } = useCurrencyPreference();

  const { data: rawProfile, isLoading: isLoadingProfile } = useProfile();
  const { data: accounts = [], isLoading: isLoadingAccounts } = useAccounts();
  const { mutate: updateProfile, isPending: isSaving } = useUpdateProfile();
  const { mutateAsync: uploadAvatar } = useUploadAvatar();

  const profileData = rawProfile as ProfileRecord | undefined;

  const [activeTab, setActiveTab] = useState<SettingsTabId>('currency');
  const [isUploading, setIsUploading] = useState(false);
  const [draft, setDraft] = useState<ProfileDraftState>({});

  const baseFullName = profileData?.full_name || '';
  const basePhone = profileData?.phone || '';
  const baseBio = profileData?.bio || '';
  const baseLanguage = profileData?.language || 'es';
  const baseGoal =
    profileData?.monthly_savings_goal !== null &&
    profileData?.monthly_savings_goal !== undefined
      ? String(profileData.monthly_savings_goal)
      : '';

  const currentFullName = draft.fullName ?? baseFullName;
  const currentPhone = draft.phone ?? basePhone;
  const currentBio = draft.bio ?? baseBio;
  const currentLanguage = draft.language ?? baseLanguage;
  const currentGoalInput = draft.goalInput ?? baseGoal;


  const currentTheme: AppearancePreviewMode =
    activeNextTheme === 'system'
      ? 'auto'
      : activeNextTheme === 'dark' || activeNextTheme === 'light'
        ? activeNextTheme
        : profileData?.theme_preference || 'auto';

  const primaryAccount = useMemo(
    () =>
      accounts.find((acc: Account) => acc.id === profileData?.primary_account_id) ??
      accounts[0] ??
      null,
    [accounts, profileData?.primary_account_id],
  );

  const primaryCardColor = primaryAccount
    ? primaryAccount.color || primaryAccount.institution?.brand_color_primary
    : null;

  useEffect(() => {
    if (isLoadingAccounts || accounts.length === 0) {
      return;
    }
    const focusAccount =
      primaryAccount ||
      accounts.find((a: Account) => a.type !== 'credit_card') ||
      accounts[0];
    const institutionId = focusAccount?.institution_id;
    if (
      institutionId &&
      preferredRate?.institutionName !== focusAccount?.institution?.name
    ) {
      void updateRateContext(institutionId);
    }
  }, [
    accounts,
    isLoadingAccounts,
    preferredRate,
    primaryAccount,
    updateRateContext,
  ]);

  const currencySummary = useMemo(() => {
    const nonCredit = accounts.filter((acc: Account) => acc.type !== 'credit_card');
    let dopTotal = 0;
    let usdTotal = 0;

    for (const acc of nonCredit) {
      const bal = Number(acc.current_balance) || 0;
      if (acc.currency === 'USD') {
        usdTotal += bal;
      } else {
        dopTotal += bal;
      }
    }

    const rate = preferredRate?.rate || null;
    const hasMixedCurrencies = dopTotal !== 0 && usdTotal !== 0;

    let combinedTotal = activeCurrency === 'USD' ? usdTotal : dopTotal;
    if (rate) {
      combinedTotal =
        activeCurrency === 'USD'
          ? usdTotal + dopTotal / rate
          : dopTotal + usdTotal * rate;
    }

    return {
      dopTotal,
      usdTotal,
      combinedTotal,
      rate,
      canCombine: !hasMixedCurrencies || Boolean(rate),
    };
  }, [accounts, activeCurrency, preferredRate]);

  const isProfileDirty =
    currentFullName !== baseFullName ||
    currentPhone !== basePhone ||
    currentBio !== baseBio;

  const handleAvatarFileSelect = async (file: File) => {
    if (!profileData?.id) {
      return;
    }
    if (!file.type.startsWith('image/')) {
      toast.error('Selecciona una imagen válida.');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      toast.error('La imagen no debe superar los 2 MB.');
      return;
    }

    setIsUploading(true);
    try {
      const response = await uploadAvatar({
        file,
        userId: profileData.id,
      });
      updateProfile(
        { avatar_url: response.url },
        {
          onSuccess: () => {
            toast.success('Foto actualizada');
          },
          onError: (error) => {
            toast.error(`Error al guardar la foto: ${error.message}`);
          },
        },
      );
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Error al procesar la imagen.';
      toast.error(message);
    } finally {
      setIsUploading(false);
    }
  };

  const handleSelectPrimaryAccount = (accountId: string) => {
    updateProfile(
      { primary_account_id: accountId },
      {
        onSuccess: () => {
          toast.success('Cuenta principal actualizada');
        },
        onError: (error) => {
          toast.error(`No se pudo actualizar: ${error.message}`);
        },
      },
    );
  };

  const handleThemeChange = (nextMode: AppearancePreviewMode) => {
    setTheme(nextMode === 'auto' ? 'system' : nextMode);
    updateProfile(
      { theme_preference: nextMode },
      {
        onError: (error) => {
          toast.error(`No se pudo guardar el tema: ${error.message}`);
        },
      },
    );
  };

  const handleCurrencyChange = (nextCurrency: CurrencyCode) => {
    setCurrencyPreference(nextCurrency, {
      onSuccess: () => toast.success(`Moneda principal cambiada a ${nextCurrency}`),
    });
  };

  const handleSaveGoal = () => {
    const numericGoal = Number(currentGoalInput);
    if (!Number.isFinite(numericGoal) || numericGoal < 0) {
      toast.error('Ingresa un monto válido para tu meta.');
      return;
    }
    updateProfile(
      { monthly_savings_goal: numericGoal },
      {
        onSuccess: () => {
          setDraft((prev) => ({ ...prev, goalInput: undefined }));
          toast.success('Meta mensual guardada');
        },
        onError: (error) => {
          toast.error(`Error al guardar meta: ${error.message}`);
        },
      },
    );
  };

  const handleSaveProfile = () => {
    const trimmedName = currentFullName.trim();
    if (!trimmedName) {
      toast.error('El nombre completo no puede estar vacío.');
      return;
    }

    updateProfile(
      // The tab shows name, phone and bio: all three are saved.
      { full_name: trimmedName, phone: currentPhone, bio: currentBio },
      {
        onSuccess: () => {
          setDraft((prev) => ({
            ...prev,
            fullName: undefined,
            phone: undefined,
            bio: undefined,
          }));
          toast.success('Perfil actualizado');
        },
        onError: (error) => {
          toast.error(`Error al guardar perfil: ${error.message}`);
        },
      },
    );
  };

  const handleSignOut = async () => {
    queryClient.clear();
    await signOut();
    router.push('/sign-in');
  };

  if (isLoadingProfile || (isLoadingAccounts && accounts.length === 0)) {
    return (
      <div className="flex flex-col gap-6 pt-4">
        <Skeleton variant="panel" label="Cargando estudio y preferencias" />
        <Skeleton variant="line" className="w-64" />
        <Skeleton variant="panel" />
      </div>
    );
  }

  const parsedGoalValue = Number(currentGoalInput);
  const displayGoal =
    Number.isFinite(parsedGoalValue) && parsedGoalValue > 0 ? parsedGoalValue : 0;
  const goalPresets =
    activeCurrency === 'DOP' ? [10000, 15000, 25000] : [150, 250, 500];

  return (
    <div className="flex flex-col">
      <SettingsHero
        fullName={currentFullName}
        email={profileData?.email}
        avatarUrl={profileData?.avatar_url || null}
        accounts={accounts}
        primaryAccountId={profileData?.primary_account_id}
        activeCurrency={activeCurrency}
        monthlyGoal={displayGoal}
        isUploading={isUploading}
        onAvatarFileSelect={(file) => {
          void handleAvatarFileSelect(file);
        }}
        onSelectPrimaryAccount={handleSelectPrimaryAccount}
        onEditCard={(accountId) => openModal('account', { accountId })}
        onAddAccount={() => openModal('account')}
      />

      <div className="mx-auto w-full max-w-6xl px-5 md:px-6 lg:px-10 pt-5 md:pt-6">
        <Tabs
          aria-label="Secciones de ajustes"
          idPrefix="settings"
          options={SETTINGS_TABS}
          value={activeTab}
          onChange={setActiveTab}
        />
      </div>

      {activeTab === 'currency' ? (
        <div
          id="settings-panel-currency"
          role="tabpanel"
          aria-labelledby="settings-currency"
          className="y2-tab-panel mx-auto w-full max-w-6xl px-5 md:px-6 lg:px-10 pt-6 grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-start"
        >
          <div className="lg:col-span-7 rounded-panel border health-card-ink p-5 md:p-6 flex flex-col gap-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0">
                <p className="small health-card-ink-muted">
                  Patrimonio combinado en Inicio
                </p>
                {currencySummary.canCombine ? (
                  <Money
                    value={currencySummary.combinedTotal}
                    currency={activeCurrency}
                    size="l"
                    className="mt-1 block text-current"
                  />
                ) : (
                  <p className="title text-current mt-1 tabular-nums">
                    {formatMoney(currencySummary.dopTotal, { currency: 'DOP' })} +{' '}
                    {formatMoney(currencySummary.usdTotal, { currency: 'USD' })}
                  </p>
                )}
              </div>

              <div className="flex flex-col items-start sm:items-end gap-1.5">
                <span className="label health-card-ink-muted">
                  Moneda principal
                </span>
                <div
                  role="group"
                  aria-label="Seleccionar moneda principal"
                  className="inline-flex items-center gap-0.5 rounded-control health-card-ink-track p-0.5"
                >
                  {(['DOP', 'USD'] as CurrencyCode[]).map((curr) => {
                    const isSelected = activeCurrency === curr;
                    return (
                      <button
                        key={curr}
                        type="button"
                        aria-pressed={isSelected}
                        disabled={isSaving}
                        onClick={() => {
                          if (!isSelected) {
                            handleCurrencyChange(curr);
                          }
                        }}
                        className={cn(
                          'h-7 rounded-chip px-3 label transition-colors duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2',
                          isSelected
                            ? 'bg-canvas text-ink font-semibold'
                            : 'health-card-ink-muted hover:text-current',
                        )}
                      >
                        {curr}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div aria-hidden="true" className="h-px w-full health-card-ink-track" />

            <p className="small health-card-ink-muted">
              Se guarda al instante y unifica los totales de Inicio sin alterar los saldos individuales de tus cuentas.
            </p>
          </div>

          <div className="lg:col-span-5 flex flex-col gap-3">
            <h2 className="title-s text-ink">Desglose por moneda</h2>
            <div className="flex flex-col divide-y divide-line border-t border-line">
              <div className="flex items-center justify-between gap-3 py-3 small">
                <span className="text-ink-2">Pesos dominicanos</span>
                <span className="font-semibold text-ink tabular-nums">
                  {formatMoney(currencySummary.dopTotal, { currency: 'DOP' })}
                </span>
              </div>
              <div className="flex items-center justify-between gap-3 py-3 small">
                <span className="text-ink-2">Dólares estadounidenses</span>
                <span className="font-semibold text-ink tabular-nums">
                  {formatMoney(currencySummary.usdTotal, { currency: 'USD' })}
                </span>
              </div>
              {currencySummary.rate ? (
                <div className="flex items-center justify-between gap-3 py-3 small">
                  <span className="text-ink-2">Tasa de referencia</span>
                  <span className="font-medium text-ink tabular-nums">
                    {currencySummary.rate.toFixed(2)} DOP / USD
                  </span>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      {activeTab === 'appearance' ? (
        <div
          id="settings-panel-appearance"
          role="tabpanel"
          aria-labelledby="settings-appearance"
          className="y2-tab-panel w-full"
        >
          <AppearanceTabPanel
            value={currentTheme}
            primaryCardColor={primaryCardColor}
            onChange={handleThemeChange}
          />
        </div>
      ) : null}

      {activeTab === 'goals' ? (
        <div
          id="settings-panel-goals"
          role="tabpanel"
          aria-labelledby="settings-goals"
          className="y2-tab-panel mx-auto w-full max-w-6xl px-5 md:px-6 lg:px-10 pt-6 grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-8 items-start"
        >
            <div className="lg:col-span-5 rounded-panel border health-card-ink p-5 md:p-6 flex flex-col gap-2">
              <p className="small health-card-ink-muted">
                Objetivo mensual de ahorro
              </p>
              {displayGoal > 0 ? (
                <Money
                  value={displayGoal}
                  currency={activeCurrency}
                  size="l"
                  className="text-current"
                />
              ) : (
                <p className="title text-current">Sin meta configurada</p>
              )}
              <p className="small health-card-ink-muted pt-1">
                Fija un monto realista para medir cuánto apartas cada mes en {activeCurrency}.
              </p>
            </div>

            <div className="lg:col-span-7 flex flex-col gap-4">
              <div className="flex flex-col sm:flex-row sm:items-end gap-2.5">
                <Field
                  label={`Definir objetivo mensual (${activeCurrency})`}
                  htmlFor="settings-goal-input"
                  className="flex-1"
                >
                  <TextInput
                    id="settings-goal-input"
                    type="number"
                    min={0}
                    step={activeCurrency === 'DOP' ? 500 : 25}
                    value={currentGoalInput}
                    disabled={isSaving}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, goalInput: e.target.value }))
                    }
                    className="tabular-nums"
                  />
                </Field>

                <Button
                  variant="primary"
                  loading={isSaving}
                  loadingLabel="Guardando..."
                  onClick={handleSaveGoal}
                  className="w-full sm:w-auto shrink-0"
                >
                  Guardar meta
                </Button>
              </div>

              <div className="flex flex-col gap-1.5">
                <span className="label text-ink-2">
                  Sugerencias rápidas en {activeCurrency}
                </span>
                <div className="grid grid-cols-3 gap-2">
                  {goalPresets.map((preset) => (
                    <Button
                      key={preset}
                      size="sm"
                      variant="secondary"
                      onClick={() =>
                        setDraft((prev) => ({
                          ...prev,
                          goalInput: String(preset),
                        }))
                      }
                      className="w-full tabular-nums"
                    >
                      {new Intl.NumberFormat('en-US').format(preset)}
                    </Button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        ) : null}

      {activeTab === 'emails' ? (
        <div
          id="settings-panel-emails"
          role="tabpanel"
          aria-labelledby="settings-emails"
          className="y2-tab-panel w-full"
        >
          <BankEmailsTabPanel />
        </div>
      ) : null}

      {activeTab === 'profile' ? (
        <div
          id="settings-panel-profile"
          role="tabpanel"
          aria-labelledby="settings-profile"
          className="y2-tab-panel mx-auto w-full max-w-6xl px-5 md:px-6 lg:px-10 pt-6 flex flex-col gap-7"
        >
            <div className="flex flex-col gap-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <Field label="Nombre completo" htmlFor="pref-fullname">
                  <TextInput
                    id="pref-fullname"
                    value={currentFullName}
                    disabled={isSaving}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, fullName: e.target.value }))
                    }
                  />
                </Field>

                <Field label="Teléfono" htmlFor="pref-phone">
                  <TextInput
                    id="pref-phone"
                    type="tel"
                    value={currentPhone}
                    disabled={isSaving}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, phone: e.target.value }))
                    }
                  />
                </Field>

                <Field
                  label="Biografía"
                  htmlFor="pref-bio"
                  className="md:col-span-2"
                >
                  <textarea
                    id="pref-bio"
                    rows={3}
                    value={currentBio}
                    disabled={isSaving}
                    placeholder="Escribe una nota sobre tus metas financieras..."
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, bio: e.target.value }))
                    }
                    className="w-full rounded-control border border-line-strong bg-surface px-3 py-2 body text-ink placeholder:text-ink-3 focus:border-action focus:outline-none disabled:opacity-50 disabled:cursor-not-allowed resize-none"
                  />
                </Field>
              </div>

              {isProfileDirty ? (
                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <span className="small text-ink-2">
                    Tienes cambios sin guardar
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="ghost"
                      disabled={isSaving}
                      onClick={() =>
                        setDraft((prev) => ({
                          ...prev,
                          fullName: undefined,
                          phone: undefined,
                          bio: undefined,
                        }))
                      }
                    >
                      Descartar
                    </Button>
                    <Button
                      variant="primary"
                      loading={isSaving}
                      loadingLabel="Guardando..."
                      onClick={handleSaveProfile}
                    >
                      Guardar cambios
                    </Button>
                  </div>
                </div>
              ) : null}
            </div>

            <div className="border-t border-line pt-5 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="title-s text-ink">Idioma</h2>
                <p className="small text-ink-2">
                  Traducción completa al inglés en preparación.
                </p>
              </div>

              <Segmented
                aria-label="Seleccionar idioma"
                size="sm"
                options={LANGUAGE_OPTIONS}
                value={currentLanguage}
                onChange={(nextLang) => {
                  setDraft((prev) => ({ ...prev, language: nextLang }));
                  toast.info('Idioma guardado localmente. Multiidioma completo en camino.');
                }}
              />
            </div>

            <div className="border-t border-line pt-5 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="title-s text-ink">Guía rápida</h2>
                <p className="small text-ink-2">
                  Recorre las 4 pantallas clave de YBank en cinco pasos.
                </p>
              </div>

              <Button
                variant="secondary"
                size="sm"
                onClick={() => startAppTour()}
              >
                Ver guía rápida
              </Button>
            </div>

            <div className="border-t border-line pt-5 flex flex-wrap items-center justify-between gap-4">
              <div className="flex flex-col gap-0.5">
                <p className="small font-semibold text-ink">
                  YBank 2.0 es software libre ({LICENSE_LABEL})
                </p>
                <a
                  href={SOURCE_CODE_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="small font-medium text-action hover:underline self-start"
                >
                  {SOURCE_CODE_LABEL} en GitHub
                </a>
              </div>

              <Button
                variant="secondary"
                onClick={() => {
                  void handleSignOut();
                }}
                className="text-debit hover:text-debit"
              >
                Cerrar sesión
              </Button>
            </div>
          </div>
      ) : null}
    </div>
  );
}
