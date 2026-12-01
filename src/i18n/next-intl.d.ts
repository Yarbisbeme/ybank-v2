import type { Messages } from '@/shared/i18n/catalogs';
import type { Locale } from '@/shared/i18n/locales';

// Message keys and locales are checked by TypeScript: t('nav.hom') fails at build time, not in
// front of the person.
declare module 'next-intl' {
  interface AppConfig {
    Locale: Locale;
    Messages: Messages;
  }
}
