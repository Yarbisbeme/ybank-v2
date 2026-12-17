'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { ArrowLeft, ArrowRight, CheckCircle2 } from 'lucide-react';
import { toast } from 'sonner';
import type { CurrencyCode } from '@/types';
import { completeOnboarding } from '@/lib/actions/auth';
import { cn } from '@/lib/utils';
import { Button, IconButton } from '@/components/atoms';
import { AmountInput, Field, SearchSelect, Segmented, TextInput } from '@/components/molecules';
import { onboardingSteps, type OnboardingStep } from '@/features/auth/onboarding-steps';

interface InstitutionItem {
  id: string;
  name: string;
}

export interface OnboardingFormProps {
  needsName: boolean;
  needsPassword: boolean;
  defaultName: string;
  institutions: InstitutionItem[];
}

/**
 * First-run setup, one screen at a time. Only the screens this person still needs are shown and
 * counted; the main account's currency is also the profile's, so it has no screen of its own.
 */
export default function OnboardingForm({
  needsName,
  needsPassword,
  defaultName,
  institutions,
}: OnboardingFormProps) {
  const t = useTranslations('onboarding');
  const [steps] = useState(() => onboardingSteps({ needsName, needsPassword }));
  const [index, setIndex] = useState(0);
  const step: OnboardingStep = steps[index];
  const total = steps.length;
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
  const handleNext = () => setIndex((prev) => Math.min(prev + 1, total - 1));
  const handleBack = () => setIndex((prev) => Math.max(prev - 1, 0));
  const backButton =
    index > 0 ? (
      <IconButton
        size="lg"
        variant="surface"
        aria-label={t('back')}
        data-testid="onboarding-back"
        disabled={loading}
        onClick={handleBack}
      >
        <ArrowLeft size={18} strokeWidth={2} />
      </IconButton>
    ) : null;

  const isValidName = formData.fullName.trim().length > 0;
  const isValidPassword = formData.password.length >= 6;
  const isValidAccount =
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
    // On the page itself, no box around it: the setup is the whole screen (design skill §8).
    <div
      className="flex flex-col gap-6"
      data-testid="onboarding-step"
      data-step={index + 1}
      data-total={total}
      data-kind={step}
    >
      {total > 1 ? (
        <div className="flex items-center justify-between gap-3" data-testid="onboarding-step-counter">
          <span className="label text-ink-2 tabular-nums">{t('step', { step: index + 1, total })}</span>
          <div className="flex items-center gap-1.5" aria-hidden="true">
            {steps.map((key, i) => (
              <span
                key={key}
                className={cn(
                  'h-1.5 rounded-chip transition-all duration-150',
                  i === index ? 'w-6 bg-action' : i < index ? 'w-3 bg-ink' : 'w-3 bg-surface-sunk',
                )}
              />
            ))}
          </div>
        </div>
      ) : null}

      {step === 'name' ? (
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
            disabled={!isValidName}
            rightIcon={<ArrowRight size={16} strokeWidth={2} />}
            onClick={handleNext}
          >
            {t('next')}
          </Button>
        </div>
      ) : null}

      {step === 'password' ? (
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
            {backButton}

            <Button
              variant="primary"
              size="lg"
              fullWidth
              disabled={!isValidPassword}
              rightIcon={<ArrowRight size={16} strokeWidth={2} />}
              onClick={handleNext}
            >
              {t('next')}
            </Button>
          </div>
        </div>
      ) : null}

      {step === 'account' ? (
        <div className="flex flex-col gap-5">
          <div>
            <h2 className="title text-ink">{t('account.title')}</h2>
            <p className="small text-ink-2 mt-1">
              {t('account.body')}
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Field label={t('account.institution')} htmlFor="institution" required>
              <SearchSelect
                id="institution"
                options={institutions.map((inst) => ({ id: inst.id, label: inst.name }))}
                value={formData.institutionId}
                onChange={(institutionId) => setFormData((prev) => ({ ...prev, institutionId }))}
                placeholder={t('account.bankPlaceholder')}
              />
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

          <Field label={t('account.balance')} htmlFor="initialBalance" optional>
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
            {backButton}

            <Button
              variant="primary"
              size="lg"
              fullWidth
              disabled={!isValidAccount}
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
