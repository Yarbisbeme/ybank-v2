'use client';

import PreferencesSection from '@/components/settings/PreferencesSection';
import SettingsHeader from '@/components/settings/SettingsHeader';
import { LICENSE_LABEL, SOURCE_CODE_LABEL, SOURCE_CODE_URL } from '@/shared/config/app';

export default function SettingsPage() {
  return (
    <div className="mx-auto max-w-3xl flex flex-col gap-6">
      <SettingsHeader />
      <PreferencesSection />
      {/* AGPL §13: on phones this is the only place the source link is reachable. */}
      <p className="small text-ink-2 text-center">
        YBank es software libre ·{' '}
        <a href={SOURCE_CODE_URL} target="_blank" rel="noopener noreferrer" className="text-action hover:underline">
          {SOURCE_CODE_LABEL} · {LICENSE_LABEL}
        </a>
      </p>
    </div>
  );
}
