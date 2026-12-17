import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { SampleTag, YMark } from '@/components/atoms';
import { CARD_PALETTE, YCard, hexToWash } from '@/components/organisms';

export interface AuthShellProps {
  title: string;
  subtitle: string;
  children: React.ReactNode;
  footer: React.ReactNode;
  asideHeadline?: string;
  asideDescription?: string;
}

/** Two-column YBank 2.0 authentication shell with flat surface and card showcase. */
export function AuthShell({
  title,
  subtitle,
  children,
  footer,
  asideHeadline,
  asideDescription,
}: AuthShellProps) {
  const t = useTranslations('auth');
  return (
    <section className="min-h-svh w-full grid grid-cols-1 lg:grid-cols-2 bg-canvas text-ink">
      <div className="flex flex-col justify-between bg-canvas lg:bg-surface lg:border-r border-line">
        <div className="shrink-0 bg-action-wash lg:bg-transparent border-b border-line lg:border-b-0 px-6 py-4 sm:px-10 lg:pt-8 lg:pb-0">
          <Link
            href="/"
            aria-label={t('backHome')}
            className="inline-flex items-center rounded-control focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
          >
            <YMark lockup size={26} />
          </Link>
        </div>

        <div className="w-full max-w-md mx-auto px-6 py-8 sm:px-10 lg:py-10 flex flex-col gap-6">
          <div className="flex flex-col gap-1.5">
            <h1 className="title-l text-ink">{title}</h1>
            <p className="body text-ink-2">{subtitle}</p>
          </div>

          {children}
        </div>

        <div data-testid="auth-footer" className="border-t border-line px-6 py-5 sm:px-10 small text-ink-2">
          {footer}
        </div>
      </div>

      {/* Only beside the form, never under it: on a phone it was a second screen of scroll that
          showed a sample card after the way in (audit P2). */}
      <div
        data-testid="auth-aside"
        className="hidden lg:flex flex-col items-center justify-center p-12 gap-8"
        style={{ backgroundColor: hexToWash(CARD_PALETTE.ultramar, 0.08) }}
      >
        <div className="w-full max-w-sm flex flex-col items-end gap-2">
          <SampleTag />
          <YCard
            name={t('sampleCard')}
            balance={48250}
            currency="DOP"
            accountType="savings"
            bankName={t('sampleBank')}
            last4="4821"
            color="ultramar"
            base="materia"
            shape="curve"
            className="w-full"
          />
        </div>

        <div className="text-center max-w-sm flex flex-col gap-2">
          <h2 className="title text-ink">{asideHeadline ?? t('asideTitle')}</h2>
          <p className="body text-ink-2">{asideDescription ?? t('asideBody')}</p>
        </div>
      </div>
    </section>
  );
}
