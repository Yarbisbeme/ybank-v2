'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import AccountCarousel from '@/components/accounts/AccountCarousel';
import CreditHealthBento from '@/components/dashboard/CreditHealthBento';
import MonthlyCategoryBreakdown from '@/components/dashboard/MonthlyCategoryBreakdown';
import HeroBalance from '@/components/dashboard/NetWorth/HeroBalance';
import ClientTransactionTable from '@/components/Transactions/ClientTransactionTable';
import TransactionFilterBar from '@/components/Transactions/TransactionFilterBar';

export default function DashboardPage() {
  const t = useTranslations('home');
  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-6 items-stretch">
      <div data-tour="hero-balance" className="order-1 lg:order-1 lg:col-span-8">
        <HeroBalance />
      </div>

      <div className="order-3 lg:order-2 lg:col-span-4">
        <CreditHealthBento />
      </div>

      <div className="order-2 lg:order-3 lg:col-span-12">
        <AccountCarousel />
      </div>

      <section
        aria-label={t('recentActivity')}
        className="order-4 lg:order-4 lg:col-span-12 xl:col-span-8 flex flex-col gap-3 md:gap-4"
      >
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="title text-ink">{t('recentActivity')}</h2>
          <Link
            href="/transactions"
            className="small text-ink-2 underline underline-offset-2 decoration-line-strong hover:text-ink transition-colors"
          >
            {t('seeAll')}
          </Link>
        </div>
        <div className="hidden md:block">
          <TransactionFilterBar />
        </div>
        <ClientTransactionTable compactMobileLimit={5} />
      </section>

      <div className="hidden md:block order-5 lg:order-5 lg:col-span-12 xl:col-span-4">
        <MonthlyCategoryBreakdown />
      </div>
    </div>
  );
}
