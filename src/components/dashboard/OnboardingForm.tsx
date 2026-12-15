'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { ArrowLeft, ArrowRight, CheckCircle2 } from 'lucide-react';
import { toast } from 'sonner';
import type { CurrencyCode } from '@/types';
import { completeOnboarding } from '@/lib/actions/auth';
import { cn } from '@/lib/utils';
import { Button, IconButton } from '@/components/atoms';
import { AmountInput, Field, Segmented, TextInput } from '@/components/molecules';

interface InstitutionItem {
  id: string;
  name: string;
}

export interface OnboardingFormProps {
  initialStep: number;
  defaultName: string;
  institutions: InstitutionItem[];
}

/** Steps in the wizard. The main account's currency is also the profile's, so it has no step of its own. */
const TOTAL_STEPS = 3;

/** Three-step account setup wizard styled with flat YBank 2.0 controls. */
export default function OnboardingForm({
  initialStep,
  defaultName,
  institutions,
}: OnboardingFormProps) {
  const t = useTranslations('onboarding');
  const [step, setStep] = useState(initialStep);
  const [loading, setLoading] = useState(false);

  const [formData, setFormData] = useState({
    fullName: defaultName,
    password: '',
    currency: 'DOP' as CurrencyCode,
    accountName: '',
    institutionId: institutions.length > 0 ? institutions[0].id : '',
    initialBalance: '',
  });

  const tf = useTranslations('feedback.onboarding');
  const handleNext = () => setStep((prev) => prev + 1);
  const handleBack = () => setStep((prev) => prev - 1);

  const isValidStep1 = formData.fullName.trim().length > 0;
  const isValidStep2 = formData.password.length >= 6;
  const isValidStep3 =
    formData.accountName.trim().length > 0 && formData.institutionId !== '';

  const handleSubmit = async () => {
    setLoading(true);
    try {
      // One call: the main account and the profile are saved together (no duplicates on retry).
      const result = await completeOnboarding({
        fullName: formData.fullName,
        password: formData.password,
        currency: formData.currency,
        accountName: formData.accountName,
        institutionId: formData.institutionId,
        initialBalance: formData.initialBalance,
      });

      if (result.success) {
        toast.success(tf('done'));
        window.location.href = '/dashboard';
        return;
      }
      toast.error(result.error);
    } catch (error) {
      if (error instanceof Error) {
        toast.error(error.message);
      } else {
        toast.error(tf('failed'));
      }
    }
    setLoading(false);
  };

  return (
    <div className="rounded-panel border border-line bg-surface p-6 sm:p-8 flex flex-col gap-6">
      <div className="flex items-center justify-between gap-3">
        <span
          className="label text-ink-2 tabular-nums"
          data-testid="onboarding-step"
          data-step={step}
          data-total={TOTAL_STEPS}
        >
          {t('step', { step, total: TOTAL_STEPS })}
        </span>
        <div className="flex items-center gap-1.5" aria-hidden="true">
          {Array.from({ length: TOTAL_STEPS }, (_, i) => i + 1).map((s) => (
            <span
              key={s}
              className={cn(
                'h-1.5 rounded-chip transition-all duration-150',
                s === step
                  ? 'w-6 bg-action'
                  : s < step
                    ? 'w-3 bg-ink'
                    : 'w-3 bg-surface-sunk',
              )}
            />
          ))}
        </div>
      </div>

      {step === 1 ? (
        <div className="flex flex-col gap-5">
          <div>
            <h2 className="title text-ink">{t('name.title')}</h2>
            <p className="small text-ink-2 mt-1">
              {t('name.body')}
            </p>
          </div>

          <Field label={t('name.label')} htmlFor="fullName" required>
            <TextInput
              id="fullName"
              value={formData.fullName}
              placeholder={t('name.placeholder')}
              onChange={(e) =>
                setFormData((prev) => ({ ...prev, fullName: e.target.value }))
              }
            />
          </Field>

          <Button
            variant="primary"
            size="lg"
            fullWidth
            disabled={!isValidStep1}
            rightIcon={<ArrowRight size={16} strokeWidth={2} />}
            onClick={handleNext}
          >
            {t('next')}
          </Button>
        </div>
      ) : null}

      {step === 2 ? (
        <div className="flex flex-col gap-5">
          <div>
            <h2 className="title text-ink">{t('password.title')}</h2>
            <p className="small text-ink-2 mt-1">
              {t('password.body')}
            </p>
          </div>

          <Field
            label={t('password.label')}
            htmlFor="password"
            hint={t('password.hint')}
            required
          >
            <TextInput
              id="password"
              type="password"
              value={formData.password}
              placeholder={t('password.placeholder')}
              onChange={(e) =>
                setFormData((prev) => ({ ...prev, password: e.target.value }))
              }
            />
          </Field>

          <div className="flex items-center gap-3">
            <IconButton
              size="lg"
              variant="surface"
              aria-label={t('back')}
              onClick={handleBack}
            >
              <ArrowLeft size={18} strokeWidth={2} />
            </IconButton>

            <Button
              variant="primary"
              size="lg"
              fullWidth
              disabled={!isValidStep2}
              rightIcon={<ArrowRight size={16} strokeWidth={2} />}
              onClick={handleNext}
            >
              {t('next')}
            </Button>
          </div>
        </div>
      ) : null}

      {step === 3 ? (
        <div className="flex flex-col gap-5">
          <div>
            <h2 className="title text-ink">{t('account.title')}</h2>
            <p className="small text-ink-2 mt-1">
              {t('account.body')}
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Field label={t('account.institution')} htmlFor="institution" required>
              <select
                id="institution"
                aria-required="true"
                value={formData.institutionId}
                onChange={(e) =>
                  setFormData((prev) => ({
                    ...prev,
                    institutionId: e.target.value,
                  }))
                }
                className="h-10 w-full rounded-control border border-line-strong bg-surface px-3 body text-ink focus:border-action focus:outline-none"
              >
                <option value="" disabled>
                  {t('account.bankPlaceholder')}
                </option>
                {institutions.map((inst) => (
                  <option key={inst.id} value={inst.id}>
                    {inst.name}
                  </option>
                ))}
              </select>
            </Field>

            <Field label={t('account.name')} htmlFor="accountName" required>
              <TextInput
                id="accountName"
                value={formData.accountName}
                placeholder={t('account.namePlaceholder')}
                onChange={(e) =>
                  setFormData((prev) => ({
                    ...prev,
                    accountName: e.target.value,
                  }))
                }
              />
            </Field>
          </div>

          <Field label={t('account.currency')} hint={t('account.currencyHint')}>
            <Segmented<CurrencyCode>
              aria-label={t('account.currency')}
              data-testid="onboarding-account-currency"
              fullWidth
              value={formData.currency}
              options={[
                { value: 'DOP', label: 'DOP', testId: 'onboarding-account-currency-DOP', disabled: loading },
                { value: 'USD', label: 'USD', testId: 'onboarding-account-currency-USD', disabled: loading },
              ]}
              onChange={(currency) => setFormData((prev) => ({ ...prev, currency }))}
            />
          </Field>

          <Field label={t('account.balance')} htmlFor="initialBalance">
            <AmountInput
              id="initialBalance"
              size="lg"
              currency={formData.currency}
              value={formData.initialBalance}
              placeholder="0.00"
              onChange={(val) =>
                setFormData((prev) => ({ ...prev, initialBalance: val }))
              }
            />
          </Field>

          <div className="flex items-center gap-3">
            <IconButton
              size="lg"
              variant="surface"
              aria-label={t('back')}
              disabled={loading}
              onClick={handleBack}
            >
              <ArrowLeft size={18} strokeWidth={2} />
            </IconButton>

            <Button
              variant="primary"
              size="lg"
              fullWidth
              disabled={!isValidStep3}
              data-testid="onboarding-enter"
              loading={loading}
              loadingLabel={t('account.saving')}
              leftIcon={<CheckCircle2 size={16} strokeWidth={2} />}
              onClick={() => {
                void handleSubmit();
              }}
            >
              {t('account.enter')}
            </Button>
          </div>
        </div>
      ) : null}

    </div>
  );
}
