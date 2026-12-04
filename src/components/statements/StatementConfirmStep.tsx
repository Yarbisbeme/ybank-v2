'use client'

import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import type { StatementApplyResult, StatementCurrency } from '@/features/statements/core/types'
import { Button, Money } from '@/components/atoms'

export interface StatementConfirmStepProps {
  accountName: string
  currency: StatementCurrency
  result: StatementApplyResult
  onImportAnother: () => void
}

/** Step 4: quiet in-page confirmation showing Postgres-computed closing balance. */
export function StatementConfirmStep({
  accountName,
  currency,
  result,
  onImportAnother,
}: StatementConfirmStepProps) {
  const router = useRouter()
  const t = useTranslations('statements.confirm')

  return (
    <div className="border-t border-line pt-5 flex flex-col items-start gap-4">
      <span className="rounded-chip border border-credit px-2 py-0.5 nav font-semibold text-credit">
        {t('badge')}
      </span>

      <div>
        <h2 className="title text-ink">
          {t('title', { count: result.addedCount, account: accountName })}
        </h2>
        <p className="small text-ink-2 mt-1">{t('balanceLabel')}</p>
        <div className="mt-1.5">
          <Money value={result.balanceAfter} currency={currency} size="xl" />
        </div>
      </div>

      <div className="flex flex-col sm:flex-row gap-2.5 w-full sm:w-auto pt-1">
        <Button
          variant="primary"
          onClick={() => router.push(`/accounts?accountId=${result.accountId}`)}
          className="w-full sm:w-auto"
        >
          {t('backToAccounts')}
        </Button>
        <Button
          variant="secondary"
          onClick={onImportAnother}
          className="w-full sm:w-auto"
        >
          {t('importAnother')}
        </Button>
      </div>
    </div>
  )
}
