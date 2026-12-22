import { Suspense } from 'react'
import Link from 'next/link'
import { ChevronLeft } from 'lucide-react'
import { getTranslations } from 'next-intl/server'
import { Skeleton } from '@/components/atoms'
import StatementImportView from '@/components/statements/StatementImportView'
import { pageTitle } from '@/shared/i18n/page-title'

export const generateMetadata = pageTitle('importStatement')

export default async function AccountImportPage() {
  const t = await getTranslations('cards')
  return (
    <div className="flex flex-col gap-1">
      {/* A way back to Cuentas at every step, as on «Importar cuentas» (audit, «Pulido» 11). */}
      <Link
        href="/accounts"
        data-testid="import-back"
        className="inline-flex min-h-11 w-fit items-center gap-1 small text-ink-2 hover:text-ink"
      >
        <ChevronLeft size={16} strokeWidth={2} aria-hidden />
        {t('importSheetBack')}
      </Link>
      <Suspense
        fallback={
          <div className="flex flex-col gap-4 max-w-5xl">
            <Skeleton variant="line" className="w-44" />
            <Skeleton variant="tile" className="h-24 w-full" />
          </div>
        }
      >
        <StatementImportView />
      </Suspense>
    </div>
  )
}
