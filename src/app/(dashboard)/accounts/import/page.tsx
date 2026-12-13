import { Suspense } from 'react'
import { Skeleton } from '@/components/atoms'
import StatementImportView from '@/components/statements/StatementImportView'
import { pageTitle } from '@/shared/i18n/page-title'

export const generateMetadata = pageTitle('importStatement')

export default function AccountImportPage() {
  return (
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
  )
}
