'use client';

import { useTranslations } from 'next-intl';
import PreferencesSection from '@/components/settings/PreferencesSection';
import { LICENSE_LABEL, SOURCE_CODE_URL } from '@/shared/config/app';

export default function SettingsPage() {
  const t = useTranslations('footer');
  return (
    <>
      <PreferencesSection />
      {/* AGPL §13: on phones this is the only place the source link is reachable on load. */}
      <p className="md:hidden small text-ink-2 text-center px-5 pt-8">
        {t('freeSoftware')}{' '}
        <a href={SOURCE_CODE_URL} target="_blank" rel="noopener noreferrer" className="text-action hover:underline">
          {t('sourceCode')} ({LICENSE_LABEL})
        </a>
      </p>
    </>
  );
}
