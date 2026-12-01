import {
  ArrowLeftRight,
  CreditCard,
  Home,
  Settings,
  type LucideIcon,
} from 'lucide-react';
import type { Messages } from '@/shared/i18n/catalogs';

type NavKey = keyof Messages['nav'];

export interface NavItem {
  href: string;
  /** Key in the "nav" catalog (src/shared/i18n/messages). */
  labelKey: NavKey;
  /** Shorter label for the mobile bottom bar, when it differs. */
  mobileLabelKey?: NavKey;
  icon: LucideIcon;
}

/** Productive application routes exposed across Sidebar, BottomNav, and MobileNavDrawer. */
export const NAV_ITEMS: NavItem[] = [
  { href: '/dashboard', labelKey: 'home', icon: Home },
  { href: '/accounts', labelKey: 'accounts', mobileLabelKey: 'accountsShort', icon: CreditCard },
  { href: '/transactions', labelKey: 'movements', icon: ArrowLeftRight },
  { href: '/settings', labelKey: 'settings', mobileLabelKey: 'settingsShort', icon: Settings },
];

export function isRouteActive(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}
