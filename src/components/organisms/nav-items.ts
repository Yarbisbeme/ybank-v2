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
  icon: LucideIcon;
}

/** Productive application routes exposed across Sidebar, BottomNav, and MobileNavDrawer. */
export const NAV_ITEMS: NavItem[] = [
  { href: '/dashboard', labelKey: 'home', icon: Home },
  { href: '/accounts', labelKey: 'accounts', icon: CreditCard },
  { href: '/transactions', labelKey: 'movements', icon: ArrowLeftRight },
  { href: '/settings', labelKey: 'settings', icon: Settings },
];

/**
 * The count of things waiting in the Buzón, keyed by the nav item that leads to it. The Buzón
 * opens on Inicio (owner, 2026-12-14), so the count sits there: a number on Movimientos sent the
 * person to a screen with nothing to review (audit A2).
 */
export function reviewBadges(count: number): Partial<Record<string, number>> {
  return { '/dashboard': count };
}

export function isRouteActive(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

/**
 * Phone bottom bar: the same four sections as the sidebar, in the same order. Cuentas has its own
 * tab (owner, 2026-12-19), so the bar always says where the person is; before, Cuentas opened only
 * from the card stack or "Ver todas" and the bar kept Inicio marked there.
 */
export const MOBILE_NAV_ITEMS: NavItem[] = NAV_ITEMS;

/** Index of the bottom-bar tab that stands for this route, or -1 when none does. */
export function mobileNavIndex(pathname: string): number {
  return MOBILE_NAV_ITEMS.findIndex((item) => isRouteActive(pathname, item.href));
}

/**
 * Order of the main routes from left to right, so a change of page can enter from the side it
 * was reached from. Cuentas sits just right of Inicio: it is one step in from there.
 */
const ROUTE_ORDER = ['/dashboard', '/accounts', '/transactions', '/settings'];

function routeRank(pathname: string): number {
  return ROUTE_ORDER.findIndex((href) => isRouteActive(pathname, href));
}

/**
 * Which way a route change moves along the bar: 'forward' to the right, 'back' to the left, or
 * null when either route is not one of the main ones or both are the same.
 */
export function navDirection(from: string, to: string): 'forward' | 'back' | null {
  const a = routeRank(from);
  const b = routeRank(to);
  if (a < 0 || b < 0 || a === b) return null;
  return b > a ? 'forward' : 'back';
}
