/**
 * Columns of the catalog tables that reach the browser (and IndexedDB).
 * Listed explicitly so a column added later is not shipped to every client by
 * default, the same reason `profiles` uses PROFILE_COLUMNS.
 */
export const TAG_COLUMNS = 'id, user_id, name, auto_key';

export const CATEGORY_COLUMNS = 'id, user_id, parent_id, key, name, type, icon, color, created_at';

export const INSTITUTION_COLUMNS =
  'id, name, logo_url, bank_code, brand_color_primary, brand_color_secondary, card_pattern, text_theme, exchange_rate_adjustment, exchange_rate_buy_adjustment, created_at';
