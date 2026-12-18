'use client';

import { useEffect, useId, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { AchievementBadge, Button, Money, Skeleton, formatMoney } from '@/components/atoms';
import { AmountInput, Field } from '@/components/molecules';
import { useUpdateProfile } from '@/hooks/useCatalogs';
import { useGettingStartedGuiding } from '@/hooks/useGettingStarted';
import { useMonthSavings } from '@/hooks/useMetrics';
import { metricsKeys } from '@/lib/metrics-keys';
import { goalPresets, savingsView } from '@/lib/savings';
import { monthName } from '@/shared/i18n/format';
import type { Locale } from '@/shared/i18n/locales';
import { useYBankStore } from '@/store/useYBankStore';

/**
 * "Ahorro de <mes>" on Inicio (plan step 7): the monthly savings goal lives next to the money it
 * measures (it was a number in Ajustes that nothing measured). Income minus spending of the month
 * against the goal; the goal is set or changed right here.
 */
export default function SavingsGoal() {
  const t = useTranslations('home.savings');
  const guiding = useGettingStartedGuiding();
  const tp = useTranslations('prefs');
  const th = useTranslations('home');
  const locale = useLocale();
  const currency = useYBankStore((s) => s.currency);
  const queryClient = useQueryClient();
  const { data: row, isLoading, isError, refetch } = useMonthSavings(currency);
  const { mutate: updateProfile, isPending: isSaving } = useUpdateProfile();
  const [editing, setEditing] = useState(false);
  const [input, setInput] = useState('');
  const headingId = useId();
  const inputId = 'savings-goal-input';

  // The currency was just switched and the row still speaks the old one: read it again.
  useEffect(() => {
    if (row && row.currency !== currency) void refetch();
  }, [row, currency, refetch]);

  // Old links to Ajustes > Metas land on /dashboard#savings-goal; the section renders after its data.
  useEffect(() => {
    if (isLoading || typeof window === 'undefined' || window.location.hash !== '#savings-goal') return;
    document.getElementById('savings-goal')?.scrollIntoView({ block: 'start' });
  }, [isLoading]);

  const monthIndex = row?.month ? Number(row.month.slice(5, 7)) - 1 : new Date().getMonth();
  const month = monthName(monthIndex, locale as Locale);
  const view = savingsView(row);

  const startEditing = () => {
    setInput(view.kind === 'no_goal' ? '' : String(view.goal));
    setEditing(true);
  };

  const saveGoal = () => {
    const goal = Number(input);
    if (input.trim() === '' || !Number.isFinite(goal) || goal < 0) {
      toast.error(tp('toasts.goalInvalid'), { testId: 'goal-error-invalid' });
      return;
    }
    updateProfile(
      { monthly_savings_goal: goal },
      {
        onSuccess: () => {
          setEditing(false);
          void queryClient.invalidateQueries({ queryKey: metricsKeys.savingsAll });
          toast.success(tp('toasts.goalSaved'));
        },
        onError: (error) => toast.error(tp('toasts.goalError', { message: error.message })),
      },
    );
  };

  // Loading and error keep the section's own shape, so nothing under the cards appears as a thin
  // line and then vanishes (QA 2026-12-14: the RPC failed, retried, and the section hid itself).
  if (isLoading) {
    return (
      <div
        data-testid="savings-goal"
        data-state="loading"
        className="py-5 border-b border-line md:border-b-0 md:py-0 flex flex-col gap-3"
      >
        <Skeleton variant="line" className="h-5 w-40" label={t('loading')} />
        <Skeleton variant="line" className="h-7 w-32" />
        <Skeleton variant="line" className="h-2" />
      </div>
    );
  }
  if (isError) {
    return (
      <section
        id="savings-goal"
        data-testid="savings-goal"
        data-state="error"
        aria-labelledby={headingId}
        className="scroll-mt-6 py-5 border-b border-line md:border-b-0 md:py-0 flex flex-col gap-2.5"
      >
        <h2 id={headingId} className="title text-ink">
          {t('title', { month })}
        </h2>
        <p className="small text-ink-2">{t('error')}</p>
        <Button
          variant="secondary"
          size="sm"
          className="self-start"
          onClick={() => void refetch()}
          data-testid="savings-goal-retry"
        >
          {t('retry')}
        </Button>
      </section>
    );
  }

  return (
    <section
      id="savings-goal"
      data-testid="savings-goal"
      data-state={view.kind === 'progress' ? (view.met ? 'met' : 'progress') : view.kind}
      aria-labelledby={headingId}
      className="scroll-mt-6 py-5 border-b border-line md:border-b-0 md:py-0 flex flex-col gap-3"
    >
      <div className="flex items-baseline justify-between gap-3">
        <h2 id={headingId} className="title text-ink">
          {t('title', { month })}
        </h2>
        {!editing && view.kind !== 'no_goal' ? (
          <Button variant="ghost" size="sm" onClick={startEditing} data-testid="savings-goal-edit">
            {t('change')}
          </Button>
        ) : null}
      </div>

      {editing ? (
        <div className="flex flex-col gap-3">
          <div className="flex flex-col sm:flex-row sm:items-end gap-2.5">
            <Field label={t('inputLabel', { currency })} htmlFor={inputId} className="flex-1">
              <AmountInput
                id={inputId}
                value={input}
                onChange={setInput}
                currency={currency}
                disabled={isSaving}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    saveGoal();
                  }
                }}
              />
            </Field>
            <div className="flex gap-2">
              <Button variant="ghost" onClick={() => setEditing(false)} disabled={isSaving}>
                {t('cancel')}
              </Button>
              <Button
                variant="primary"
                onClick={saveGoal}
                loading={isSaving}
                loadingLabel={tp('goals.saving')}
                data-testid="savings-goal-save"
              >
                {t('save')}
              </Button>
            </div>
          </div>
          <div role="group" aria-label={t('presets')} className="flex flex-wrap gap-2">
            {goalPresets(currency).map((preset) => (
              <Button
                key={preset}
                size="sm"
                variant="secondary"
                className="tabular-nums"
                onClick={() => setInput(String(preset))}
              >
                {formatMoney(preset, { currency })}
              </Button>
            ))}
          </div>
        </div>
      ) : view.kind === 'no_goal' ? (
        <div className="flex flex-col items-start gap-2.5">
          <p className="body text-ink-2">{t('noGoalBody')}</p>
          {/* While "Primeros pasos" guides, it is Inicio's only invitation. */}
          {guiding ? null : (
            <Button
              variant="secondary"
              size="sm"
              className="y2-appear"
              onClick={startEditing}
              data-testid="savings-goal-set"
            >
              {t('set')}
            </Button>
          )}
        </div>
      ) : view.kind === 'no_rate' ? (
        <p className="small text-ink-2">
          {t('noRate', { goal: formatMoney(view.goal, { currency }) })}
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          <div data-savings-figure className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            {view.approx ? (
              <span
                data-testid="savings-goal-approx"
                aria-label={th('approximate')}
                className="title text-ink-2"
              >
                ≈
              </span>
            ) : null}
            <Money value={view.saved} currency={currency} size="l" className="text-ink" />
            <span className="small text-ink-2 tabular-nums">
              {t('of', { goal: formatMoney(view.goal, { currency }) })}
            </span>
            {view.met ? <AchievementBadge label={t('met')} data-testid="savings-goal-met" /> : null}
          </div>
          <div
            role="meter"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={view.pct}
            aria-label={t('barLabel', {
              saved: formatMoney(view.saved, { currency }),
              goal: formatMoney(view.goal, { currency }),
            })}
            data-testid="savings-goal-bar"
            data-pct={view.pct}
            className="h-2 w-full rounded-chip bg-line-strong"
          >
            {/* Lime only when the goal is met: it is an achievement. */}
            <div
              className={view.met ? 'h-full rounded-chip bg-lime' : 'h-full rounded-chip bg-ink'}
              style={{ width: `${view.pct}%` }}
            />
          </div>
          <p className="caption text-ink-2 tabular-nums" data-testid="savings-goal-note">
            {view.met
              ? t('metBody')
              : view.saved < 0
                ? t('negative')
                : t('left', { amount: formatMoney(view.left, { currency }) })}
          </p>
        </div>
      )}
    </section>
  );
}
