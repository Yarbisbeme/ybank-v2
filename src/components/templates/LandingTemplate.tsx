import Link from 'next/link';
import { useTranslations } from 'next-intl';
import {
  ArrowRight,
  Eye,
  KeyRound,
  Landmark,
  Mail,
  Sparkles,
} from 'lucide-react';
import { LICENSE_LABEL, SOURCE_CODE_URL, TEST_REPORT_URL } from '@/shared/config/app';
import { Money, SampleTag, YMark } from '@/components/atoms';
import { CARD_PALETTE, MoveRow } from '@/components/organisms';
import { LandingCardDesigner } from './LandingCardDesigner';
import { LandingHero } from './LandingHero';
import { sampleAccounts, sampleMoves } from './landing-samples';
import { cardMarkPattern, cardMarkStyle } from '@/components/organisms/card-mark';

/** Core YBank capabilities paired with concrete examples verified in E2E. */
const FEATURE_ITEMS = [
  { num: '01', titleKey: 'emails', descKey: 'emailsDesc' },
  { num: '02', titleKey: 'tax', descKey: 'taxDesc' },
  { num: '03', titleKey: 'currenciesTitle', descKey: 'currenciesDesc' },
  { num: '04', titleKey: 'credit', descKey: 'creditDesc' },
] as const;

const TRUST = [
  { icon: Landmark, key: 'notBank' },
  { icon: KeyRound, key: 'noPassword' },
  { icon: Eye, key: 'private' },
  { icon: Sparkles, key: 'free' },
] as const;

const SAMPLE_CREDIT_USED_PCT = 22;

/**
 * Public landing page, built as scenes rather than sections: each one shows a
 * part of the real product with a few words, in the app's own visual language
 * (colour washes that follow the card, the 3D stack, big type). Speaks first to
 * a friend in the Dominican Republic. Signed-in visitors never see it
 * (route-gate sends them to Inicio).
 */
export function LandingTemplate() {
  const t = useTranslations('landing');
  const tFooter = useTranslations('footer');
  return (
    <div className="min-h-screen bg-canvas text-ink flex flex-col overflow-x-hidden">
      <header className="sticky top-0 z-sticky bg-canvas border-b border-line">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-5 sm:px-6 lg:px-8">
          <Link
            href="/"
            aria-label={t('home')}
            className="inline-flex items-center rounded-control focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
          >
            <YMark lockup size={28} />
          </Link>
          <nav aria-label={t('access')}>
            <Link
              href="/sign-in"
              className="inline-flex h-10 items-center rounded-control px-3 body-strong text-ink transition-[background-color,scale] duration-150 hover:bg-surface-sunk motion-safe:active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
            >
              {t('signIn')}
            </Link>
          </nav>
        </div>
      </header>

      <main className="flex-1">
        <LandingHero />

        {/* Scene: your month, with the real list and amounts. */}
        <section aria-label={t('month.title')}>
          <div className="mx-auto max-w-6xl px-5 sm:px-6 lg:px-8 py-16 sm:py-20 grid grid-cols-1 lg:grid-cols-2 gap-10 items-center">
            <div className="flex flex-col gap-4">
              <div className="flex flex-wrap items-center gap-3">
                <h2 className="title-l text-ink">{t('month.title')}</h2>
                <SampleTag />
              </div>
              <div className="flex flex-col gap-1 pt-2">
                <Money value={48250} currency="DOP" size="hero" className="whitespace-nowrap" />
                <p className="title-s text-ink tabular-nums">
                  + <Money value={1200} currency="USD" size="amount" />
                </p>
              </div>
              <div className="flex flex-col gap-2 max-w-sm pt-2">
                <div className="flex items-baseline justify-between body text-ink">
                  <span>{t('month.creditUsed')}</span>
                  <span className="body-strong tabular-nums">{SAMPLE_CREDIT_USED_PCT}%</span>
                </div>
                <div className="h-2 rounded-chip bg-surface-sunk border border-line overflow-hidden" aria-hidden>
                  <div className="h-full bg-credit" style={{ width: `${SAMPLE_CREDIT_USED_PCT}%` }} />
                </div>
              </div>
            </div>

            <div data-testid="landing-sample-moves" className="flex flex-col">
              {sampleMoves((key) => t(`samples.${key}`)).map((move) => (
                <MoveRow
                  key={move.id}
                  transaction={move}
                  cardMark={cardMarkStyle(move.account_id, sampleAccounts((key) => t(`samples.${key}`)))}
                  cardPattern={cardMarkPattern(move.account_id, sampleAccounts((key) => t(`samples.${key}`)))}
                  activeAccountId="sample-nomina"
                />
              ))}
            </div>
          </div>
        </section>

        <LandingCardDesigner />

        {/* What it does today: a real DGII / bank-email receipt beside a numbered index. */}
        <section aria-label={t('features.region')}>
          <div className="mx-auto max-w-6xl px-5 sm:px-6 lg:px-8 py-16 sm:py-20 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-start">
            <div className="lg:col-span-5 flex flex-col gap-5">
              <div className="flex flex-col gap-2">
                <h2 className="title-l text-ink">{t('features.title')}</h2>
                <p className="body text-ink-2">{t('features.lead')}</p>
              </div>

              <div className="rounded-panel border border-line-strong bg-surface p-5 flex flex-col gap-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 label text-ink-2">
                    <Mail size={14} strokeWidth={2} aria-hidden />
                    <span>{t('features.receiptSource')}</span>
                  </span>
                  <span className="font-mono text-xs text-ink-2">{t('features.receiptKind')}</span>
                </div>

                <div className="flex flex-col gap-1">
                  <p className="body-strong text-ink">{t('features.receiptTitle')}</p>
                  <Money value={-20030} currency="DOP" size="l" sign="auto" />
                </div>

                <div className="self-start inline-flex items-center gap-2 rounded-control border border-line bg-canvas px-2.5 py-1.5">
                  <span
                    aria-hidden="true"
                    className="h-3.5 w-5.5 shrink-0 rounded-chip border border-line"
                    style={{ backgroundColor: CARD_PALETTE.ultramar }}
                  />
                  <span className="small font-semibold text-ink">{t('samples.payroll')}</span>
                  <span className="card-number text-ink-2">•••• 4821</span>
                </div>

                <div className="border-t border-dashed border-line-strong pt-3.5 flex flex-col gap-2.5">
                  <div className="flex items-baseline justify-between gap-3 small">
                    <span className="text-ink-2">{t('features.receiptTransfer')}</span>
                    <Money value={20000} currency="DOP" size="small" className="font-semibold text-ink" />
                  </div>
                  <div className="flex items-baseline justify-between gap-3 small">
                    <span className="text-ink-2">{t('features.receiptTax')}</span>
                    <Money value={30} currency="DOP" size="small" className="font-semibold text-ink" />
                  </div>
                </div>

                <div className="border-t border-line pt-3 flex items-center justify-between label text-credit">
                  <span>{t('features.receiptFooter')}</span>
                  <span className="font-mono font-medium">{t('features.receiptItems')}</span>
                </div>
              </div>
            </div>

            <ol className="lg:col-span-7 flex flex-col">
              {FEATURE_ITEMS.map(({ num, titleKey, descKey }) => (
                <li
                  key={titleKey}
                  className="flex items-start gap-3.5 py-4 sm:py-5 border-t border-line last:border-b"
                >
                  <span className="w-6 shrink-0 font-mono text-xs text-ink-2 pt-0.5 tabular-nums">
                    {num}
                  </span>
                  <div className="min-w-0">
                    <h3 className="title-s text-ink">{t(`features.${titleKey}`)}</h3>
                    <p className="body text-ink-2 mt-1">{t(`features.${descKey}`)}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* Trust is the first objection with money: bold promise + dense 2x2 grid on mobile. */}
        <section aria-label={t('trust.region')} className="ink-band border-t">
          <div className="mx-auto max-w-6xl px-5 sm:px-6 lg:px-8 py-16 sm:py-20 flex flex-col gap-9">
            <div className="max-w-xl flex flex-col gap-2.5">
              <h2 className="title-l">{t('trust.headline')}</h2>
              <p className="title-s ink-band-muted">{t('trust.lead')}</p>
            </div>

            <ul className="grid grid-cols-2 lg:grid-cols-4 gap-x-4 gap-y-5 sm:gap-6">
              {TRUST.map(({ icon: Icon, key }) => (
                <li key={key} className="border-t ink-band-border pt-3.5 flex flex-col gap-2">
                  <Icon size={20} strokeWidth={2} aria-hidden />
                  <h3 className="title-s">{t(`trust.${key}`)}</h3>
                  <p className="small ink-band-muted">{t(`trust.${key}Desc`)}</p>
                </li>
              ))}
            </ul>

            <Link
              href="/sign-up"
              className="w-full sm:w-auto sm:self-start inline-flex h-12 items-center justify-center gap-2 rounded-control bg-action px-6 body-strong text-action-ink transition-[background-color,scale] duration-150 hover:bg-action-press motion-safe:active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
            >
              <span>{t('signUpFree')}</span>
              <ArrowRight size={18} strokeWidth={2} />
            </Link>
          </div>
        </section>
      </main>

      <footer className="ink-band ink-band-muted border-t ink-band-border">
        <div className="mx-auto flex max-w-6xl flex-col sm:flex-row items-center justify-between gap-4 px-5 sm:px-6 lg:px-8 py-6 body">
          <p>© 2026 YBank</p>
          <div className="flex flex-wrap items-center justify-center gap-5">
            <Link href="/sign-in" className="hover:text-current hover:underline underline-offset-4 transition-colors">
              {t('signIn')}
            </Link>
            <Link href="/sign-up" className="hover:text-current hover:underline underline-offset-4 transition-colors">
              {t('signUp')}
            </Link>
            <a
              href={SOURCE_CODE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-current hover:underline underline-offset-4 transition-colors"
            >
              {tFooter('sourceCode')} · {LICENSE_LABEL}
            </a>
            <a
              href={TEST_REPORT_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-current hover:underline underline-offset-4 transition-colors"
            >
              {tFooter('testReport')}
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
