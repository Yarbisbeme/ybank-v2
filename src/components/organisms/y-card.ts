import type { CSSProperties } from 'react';
import type { AccountType, CustomPattern } from '@/types';
import type {
  CardBaseValue,
  CardFinishValue,
  CardNetworkValue,
  CardShapeIntensityValue,
} from '@/lib/validation';

export type CardBase = 'plana' | 'degradado' | 'materia';
export type CardShape =
  | 'none'
  | 'geo'
  | 'dots'
  | 'curve'
  | 'waves'
  | 'lines'
  | 'malla';
export type CardFinish = 'mate' | 'metal' | 'holo';
export type CardNetwork = 'VISA' | 'Mastercard' | '';

export type CardColorKey =
  | 'ultramar'
  | 'tinta'
  | 'coral'
  | 'lima'
  | 'menta'
  | 'marino'
  | 'vino'
  | 'rosa'
  | 'hueso'
  | 'turquesa'
  | 'uva'
  | 'oro';

/** Canonical 12-color YBank 2.0 user card palette (permitted hex registry). */
export const CARD_PALETTE: Record<CardColorKey, string> = {
  ultramar: '#1f4bff',
  tinta: '#0e0e10',
  coral: '#e4572e',
  lima: '#c6f432',
  menta: '#2bb673',
  marino: '#0b3d91',
  vino: '#7a1f2b',
  rosa: '#f2b8c6',
  hueso: '#f4f3ef',
  turquesa: '#00a3a3',
  uva: '#5b2a86',
  oro: '#d4a017',
};

export const CARD_METAL_HEX = '#b9b8b3';
/** How far the metal finish pulls the card's own color toward brushed steel (plan step 8). */
export const CARD_METAL_TINT = 0.3;

function parseHexRgb(hex: string): [number, number, number] | null {
  const clean = hex.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    return [
      parseInt(clean[0] + clean[0], 16),
      parseInt(clean[1] + clean[1], 16),
      parseInt(clean[2] + clean[2], 16),
    ];
  }
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    return [
      parseInt(clean.slice(0, 2), 16),
      parseInt(clean.slice(2, 4), 16),
      parseInt(clean.slice(4, 6), 16),
    ];
  }
  return null;
}

/** Linearly mixes two hex colors into an rgb() CSS value for material card depth. */
export function mixHex(hex: string, toHex: string, amount: number): string {
  const fromRgb = parseHexRgb(resolveCardHex(hex)) ?? [31, 75, 255];
  const toRgb = parseHexRgb(resolveCardHex(toHex)) ?? [14, 14, 16];
  const mixChannel = (idx: number) =>
    Math.round(fromRgb[idx] * (1 - amount) + toRgb[idx] * amount);
  return `rgb(${mixChannel(0)}, ${mixChannel(1)}, ${mixChannel(2)})`;
}

/** Turns the rgb() value mixHex returns back into a hex color. */
function rgbToHex(rgb: string): string {
  const parts = rgb.match(/\d+/g)?.map(Number) ?? [0, 0, 0];
  return `#${parts.slice(0, 3).map((c) => c.toString(16).padStart(2, '0')).join('')}`;
}

/**
 * The metal finish tints the card's own color instead of replacing it (plan step 8): a blue
 * metal card stays blue, only brushed toward steel. Every palette color keeps 4.5:1 with its ink.
 */
export function getMetalTintHex(color?: string | null): string {
  return rgbToHex(mixHex(resolveCardHex(color), CARD_METAL_HEX, CARD_METAL_TINT));
}

/** The card's first and second colors once the finish is applied. */
function finishColors(
  finish: CardFinish,
  color?: string | null,
  secondaryColor?: string | null,
): { primary: string; secondary: string } {
  const secondary = secondaryColor ? resolveCardHex(secondaryColor) : CARD_PALETTE.tinta;
  if (finish === 'metal') {
    return { primary: getMetalTintHex(color), secondary: getMetalTintHex(secondary) };
  }
  return { primary: resolveCardHex(color), secondary };
}

/** How far the materia base lightens its top corner and darkens its bottom one. */
const MATERIA_LIGHT_EDGE = 0.18;
const MATERIA_DARK_EDGE = 0.28;
/** How far along a two-color gradient the card's text reaches. */
const DEGRADADO_TEXT_REACH = 0.66;

/** Resolves a CardColorKey or raw hex string into a normalized hex color. */
export function resolveCardHex(color?: string | null): string {
  if (!color) {
    return CARD_PALETTE.ultramar;
  }
  const key = color.toLowerCase() as CardColorKey;
  if (key in CARD_PALETTE) {
    return CARD_PALETTE[key];
  }
  const rgb = parseHexRgb(color);
  if (!rgb) {
    return CARD_PALETTE.ultramar;
  }
  return `#${rgb.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
}

/** Standard perceived luminance (0..255) used for automatic card text contrast. */
export function getCardLuminance(hex: string): number {
  const rgb = parseHexRgb(hex);
  if (!rgb) {
    return 0;
  }
  const [r, g, b] = rgb;
  return (r * 299 + g * 587 + b * 114) / 1000;
}

/** WCAG 2.x relative luminance (0..1) of a hex color. */
export function getRelativeLuminance(hex: string): number {
  const rgb = parseHexRgb(hex);
  if (!rgb) {
    return 0;
  }
  const [r, g, b] = rgb.map((channel) => {
    const c = channel / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2.x contrast ratio (1..21) between two hex colors. */
export function getContrastRatio(a: string, b: string): number {
  const la = getRelativeLuminance(a);
  const lb = getRelativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

const CARD_INK_LIGHT = '#ffffff';
const CARD_INK_DARK = '#0e0e10';

/**
 * Picks the card ink (white or ink) with the higher WCAG contrast against the card color.
 * The old perceived-luminance cut (> 150) left white text on menta, turquesa and coral at
 * 2.6–3.7:1, unreadable for the 12 px bank name and type on the card.
 */
export function getCardTextTone(hex: string): 'light' | 'dark' {
  return getContrastRatio(CARD_INK_DARK, hex) > getContrastRatio(CARD_INK_LIGHT, hex)
    ? 'dark'
    : 'light';
}

/**
 * The colors a card's surface shows under its text. A gradient card can run from coral to
 * near-black, so the ink has to read on all of that, not only on the chosen color.
 */
export function getCardSurfaceStops(options: {
  base?: CardBase;
  color?: string | null;
  secondaryColor?: string | null;
  finish?: CardFinish;
}): string[] {
  const finish = options.finish ?? 'mate';
  const base = options.base ?? 'materia';
  const { primary, secondary } = finishColors(finish, options.color, options.secondaryColor);

  if (base === 'plana') {
    return [primary];
  }
  if (base === 'degradado') {
    // The text sits on the first two thirds of the 135° gradient (name, balance and last four on
    // the left, the type and star at the top right); the far corner holds no text.
    return [
      primary,
      rgbToHex(mixHex(primary, secondary, DEGRADADO_TEXT_REACH / 2)),
      rgbToHex(mixHex(primary, secondary, DEGRADADO_TEXT_REACH)),
    ];
  }
  return [
    rgbToHex(mixHex(primary, '#ffffff', MATERIA_LIGHT_EDGE)),
    primary,
    rgbToHex(mixHex(primary, '#000000', MATERIA_DARK_EDGE)),
  ];
}

/**
 * Picks the ink (white or ink) whose worst contrast under the card's text is higher, so the
 * balance and the last four digits stay readable where the gradient runs dark.
 */
export function getCardSurfaceTone(options: {
  base?: CardBase;
  color?: string | null;
  secondaryColor?: string | null;
  finish?: CardFinish;
}): 'light' | 'dark' {
  const stops = getCardSurfaceStops(options);
  const worst = (ink: string) => Math.min(...stops.map((stop) => getContrastRatio(ink, stop)));
  return worst(CARD_INK_DARK) > worst(CARD_INK_LIGHT) ? 'dark' : 'light';
}

/** Returns the exact ink hex for a card, judged on its whole surface (base, gradient and finish). */
export function getCardInkHex(
  color?: string | null,
  finish: CardFinish = 'mate',
  base: CardBase = 'plana',
  secondaryColor?: string | null,
): string {
  return getCardSurfaceTone({ base, color, secondaryColor, finish }) === 'dark'
    ? CARD_INK_DARK
    : CARD_INK_LIGHT;
}

/** Computes a subtle section wash color (default 12% opacity) from the active card. */
/** The bottom bar's surface in each theme (--surface in tokens.css). */
/** The floating bottom bar sits on surface-raised. */
const NAV_SURFACE = { light: '#ffffff', dark: '#202024' } as const;
const NAV_INK = { light: '#0e0e10', dark: '#f4f3ef' } as const;

/**
 * Colour of the bottom bar's active-tab mark: the card in focus, so the active card tints the
 * navigation too. Null (the mark falls back to ink) when there is no card in focus or its colour
 * would get lost on the bar, under 3:1 against the surface.
 */
export function getNavMarkColor(
  color: string | null | undefined,
  theme: 'light' | 'dark',
): string | null {
  if (!color) {
    return null;
  }
  const hex = resolveCardHex(color);
  return getContrastRatio(hex, NAV_SURFACE[theme]) >= 3 ? hex : null;
}

/**
 * Background of the bottom bar's active tab, which wraps its icon: the mark colour mixed into the
 * bar (16% light, 24% dark), or a quiet ink (8% light, 12% dark) when there is no card colour to
 * use, so the icon on it always keeps its contrast.
 */
export function getNavTileColor(markColor: string | null, theme: 'light' | 'dark'): string {
  return markColor
    ? rgbToHex(mixHex(markColor, NAV_SURFACE[theme], theme === 'light' ? 0.84 : 0.76))
    : rgbToHex(mixHex(NAV_INK[theme], NAV_SURFACE[theme], theme === 'light' ? 0.92 : 0.88));
}

export function hexToWash(hex: string, alpha = 0.12): string {
  const rgb = parseHexRgb(resolveCardHex(hex));
  if (!rgb) {
    return `rgba(31, 75, 255, ${alpha})`;
  }
  const [r, g, b] = rgb;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/** Maps account types to clear Spanish labels (closes U1: savings is never DEBIT). */
export type AccountTypeKey = 'savings' | 'checking' | 'credit_card' | 'cash' | 'investment' | 'other';

/** Key of accounts.types.* for an account type (each client words it in its language). */
export function accountTypeKey(type: AccountType | string | undefined | null): AccountTypeKey {
  switch (type) {
    case 'savings':
    case 'checking':
    case 'credit_card':
    case 'cash':
    case 'investment':
      return type;
    default:
      return 'other';
  }
}

/**
 * Pattern a card starts with when nobody chose one, by account type, so three new accounts of
 * different kinds do not look alike. The person can always pick another in the designer.
 */
const DEFAULT_PATTERN_BY_TYPE: Record<AccountTypeKey, CustomPattern> = {
  savings: 'curve',
  checking: 'lines',
  credit_card: 'geometric',
  cash: 'dots',
  investment: 'waves',
  other: 'mesh',
};

export function defaultPatternForType(type: AccountType | string | undefined | null): CustomPattern {
  return DEFAULT_PATTERN_BY_TYPE[accountTypeKey(type)];
}

/**
 * Maps persisted database card_pattern values into YCard 5-layer shape tokens. With no pattern
 * stored, the account type picks the default (curves when the type is unknown).
 */
export function mapDbPatternToCardShape(
  pattern?: CustomPattern | string | null,
  accountType?: AccountType | string | null,
): CardShape {
  switch (pattern) {
    case 'solid':
      return 'none';
    case 'geometric':
      return 'geo';
    case 'mesh':
      return 'malla';
    case 'dots':
      return 'dots';
    case 'curve':
      return 'curve';
    case 'waves':
      return 'waves';
    case 'lines':
      return 'lines';
    // Soft curves by default (owner's decision). The old logo-leaf pattern ("hojas") was retired:
    // it did not match YBank's identity, so any value left from it also gets curves.
    case 'hojas':
      return 'curve';
    default:
      return accountType ? mapDbPatternToCardShape(defaultPatternForType(accountType)) : 'curve';
  }
}

/** Builds inline surface styles for YCard base layers without exposing hexes in TSX. */
export function getCardBackgroundStyle(options: {
  base: CardBase;
  color?: string | null;
  secondaryColor?: string | null;
  finish?: CardFinish;
}): CSSProperties {
  const { primary, secondary } = finishColors(
    options.finish ?? 'mate',
    options.color,
    options.secondaryColor,
  );

  if (options.base === 'plana') {
    return { backgroundColor: primary };
  }

  if (options.base === 'degradado') {
    return {
      backgroundImage: `linear-gradient(135deg, ${primary} 0%, ${secondary} 100%)`,
    };
  }

  const lightEdge = mixHex(primary, '#ffffff', MATERIA_LIGHT_EDGE);
  const darkEdge = mixHex(primary, '#000000', MATERIA_DARK_EDGE);
  return {
    backgroundColor: primary,
    backgroundImage: `linear-gradient(155deg, ${lightEdge} 0%, ${primary} 48%, ${darkEdge} 100%)`,
  };
}

/** Micro-texture overlay per finish matching YBank 2.0 bundle.js. */
export function getCardTextureStyle(finish: CardFinish): CSSProperties | null {
  if (finish === 'metal') {
    return {
      backgroundImage:
        'repeating-linear-gradient(90deg, rgba(255, 255, 255, 0.18) 0 1px, rgba(0, 0, 0, 0.05) 1px 3px)',
    };
  }
  if (finish === 'mate') {
    return {
      backgroundImage:
        'repeating-radial-gradient(circle at 30% 40%, rgba(0, 0, 0, 0.05) 0 1px, transparent 1px 3px)',
    };
  }
  return null;
}

/** Pointer-reactive holographic conic spectrum layer. */
export function getCardHoloStyle(px: number, py: number): CSSProperties {
  return {
    backgroundImage: `conic-gradient(from ${(px * 3.6).toFixed(1)}deg at ${px}% ${py}%, #ff8a8a, #ffe27a, #9cffb0, #8ad8ff, #c79bff, #ff8a8a)`,
  };
}

  /** Returns tonal section wash alpha matching YBank 2.0 dark/light tokens (#26 vs #1F). */
  export function getCardWashAlpha(isDark: boolean): number {
    return isDark ? 0.15 : 0.12;
  }

  /** Resolves progress bar color with dark-mode contrast guard for low-luminance cards. */
  export function getCardBarColor(
    color: string | null | undefined,
    isDark: boolean,
  ): string {
    const hex = resolveCardHex(color);
    if (isDark && getCardLuminance(hex) < 40) {
      return 'var(--ink)';
    }
    return hex;
  }

  /** Dynamic pointer-driven specular sheen over material/gradient/metallic cards. */
  export function getCardSheenStyle(
    base: CardBase,
    finish: CardFinish,
    px: number,
    py: number,
  ): CSSProperties | null {
    if (base === 'plana' && finish === 'mate') {
      return null;
    }
    if (finish === 'metal') {
      return {
        backgroundImage: `linear-gradient(${100 + px * 0.6}deg, transparent ${px - 25}%, rgba(255, 255, 255, 0.6) ${px}%, transparent ${px + 25}%)`,
      };
    }
    const alpha = finish === 'holo' ? 0.45 : 0.26;
    return {
      backgroundImage: `radial-gradient(circle at ${px}% ${py}%, rgba(255, 255, 255, ${alpha}), transparent 55%)`,
    };
  }

// The database stores card style values in English (see the accounts_card_style
// migration); the designer and YCard use the Spanish tokens of the visual spec.
const BASE_FROM_DB: Record<CardBaseValue, CardBase> = {
  flat: 'plana',
  gradient: 'degradado',
  textured: 'materia',
};
const BASE_TO_DB: Record<CardBase, CardBaseValue> = {
  plana: 'flat',
  degradado: 'gradient',
  materia: 'textured',
};
const FINISH_FROM_DB: Record<CardFinishValue, CardFinish> = {
  matte: 'mate',
  metal: 'metal',
  holo: 'holo',
};
const FINISH_TO_DB: Record<CardFinish, CardFinishValue> = {
  mate: 'matte',
  metal: 'metal',
  holo: 'holo',
};
const NETWORK_FROM_DB: Record<CardNetworkValue, CardNetwork> = {
  visa: 'VISA',
  mastercard: 'Mastercard',
};
const NETWORK_TO_DB: Record<CardNetwork, CardNetworkValue | null> = {
  VISA: 'visa',
  Mastercard: 'mastercard',
  '': null,
};

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

/** Visual style of a card as YCard consumes it. */
export interface CardStyle {
  base: CardBase;
  /** null = no stored or derivable second colour. */
  secondaryColor: string | null;
  shapeIntensity: 0 | 1 | 2;
  finish: CardFinish;
  network: CardNetwork;
}

/** Card style columns of an account row, as persisted. */
export interface DbCardStyle {
  card_base: CardBaseValue;
  card_shape_intensity: CardShapeIntensityValue;
  card_finish: CardFinishValue;
  network: CardNetworkValue | null;
  color_secondary?: string;
}

interface CardStyleSource {
  card_base?: string | null;
  card_shape_intensity?: number | null;
  card_finish?: string | null;
  network?: string | null;
  color_secondary?: string | null;
  institution?: { brand_color_secondary?: string | null } | null;
}

/** Reads a stored account into YCard style props, with the DB defaults for missing values. */
export function getAccountCardStyle(account: CardStyleSource): CardStyle {
  const intensity = account.card_shape_intensity;
  return {
    base: BASE_FROM_DB[account.card_base as CardBaseValue] ?? 'materia',
    secondaryColor:
      account.color_secondary || account.institution?.brand_color_secondary || null,
    shapeIntensity: intensity === 0 || intensity === 2 ? intensity : 1,
    finish: FINISH_FROM_DB[account.card_finish as CardFinishValue] ?? 'mate',
    network: NETWORK_FROM_DB[account.network as CardNetworkValue] ?? '',
  };
}

/**
 * Converts designer state into the columns to save.
 *
 * color_secondary is only written for gradient cards: NULL means "derived by the
 * UI", so a flat or textured card must not freeze the derived colour into the row.
 * Cash accounts have no card network.
 */
export function toDbCardStyle(
  style: CardStyle,
  options: { isCash?: boolean } = {},
): DbCardStyle {
  const result: DbCardStyle = {
    card_base: BASE_TO_DB[style.base],
    card_shape_intensity: style.shapeIntensity,
    card_finish: FINISH_TO_DB[style.finish],
    network: options.isCash ? null : NETWORK_TO_DB[style.network],
  };
  if (
    style.base === 'degradado' &&
    style.secondaryColor &&
    HEX_COLOR.test(style.secondaryColor)
  ) {
    result.color_secondary = style.secondaryColor;
  }
  return result;
}

export interface CardHeaderResolution {
  leftLabel: string | null;
  showRightType: boolean;
}

/**
 * Resolves header labels without repeating the account type on both top corners
 * when a card has neither a bank logo nor a bank name. Nor does it repeat the name: a cash
 * account called «Efectivo» read «Efectivo» twice, top corner and face (Cuentas critique
 * point 5, 2026-12-21).
 */
export function resolveCardHeader({
  bankName,
  bankLogoUrl,
  typeLabel,
  name,
}: {
  bankName?: string | null;
  bankLogoUrl?: string | null;
  typeLabel: string;
  name?: string | null;
}): CardHeaderResolution {
  if (bankLogoUrl) {
    return { leftLabel: null, showRightType: true };
  }
  const trimmedBank = bankName?.trim();
  if (trimmedBank) {
    return { leftLabel: trimmedBank, showRightType: true };
  }
  const sameAsName = (name ?? '').trim().toLocaleLowerCase() === typeLabel.trim().toLocaleLowerCase();
  return { leftLabel: sameAsName ? null : typeLabel, showRightType: false };
}

/**
 * The number line at the card's foot. A debit card without its digits keeps «•••• ····»; cash
 * has no number, so it shows none rather than an invented «•••• 0000» (Cuentas critique
 * point 5, 2026-12-21). Other accounts keep the placeholder their face was designed around.
 */
export function cardNumberText({
  last4,
  debitCard,
  accountType,
}: {
  last4?: string | null;
  debitCard: boolean;
  accountType?: string | null;
}): string | null {
  if (last4) return `•••• ${last4}`;
  if (debitCard) return '•••• ····';
  if (accountType === 'cash') return null;
  return '•••• 0000';
}
