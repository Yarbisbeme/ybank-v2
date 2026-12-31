'use client';

import { useMutation } from '@tanstack/react-query';
import { getSupabaseBrowserClient } from '@/shared/supabase/browser';
import type { Locale } from '@/shared/i18n/locales';
import { rdDateOf } from '@/lib/rd-date';
import {
  buildExportWorkbookBuffer,
  exportFileName,
  type ExportAccount,
  type ExportMovement,
} from '@/features/account-import/browser/build-export';
import { saveXlsxBuffer } from '@/features/account-import/browser/save-xlsx';

const EXPORT_ACCOUNT_COLUMNS =
  'id, name, type, currency, institution_id, last_4_digits, current_balance, credit_limit, cutoff_day, payoff_day, is_active';
const EXPORT_MOVEMENT_COLUMNS =
  'date, type, amount, target_amount, description, account_id, transfer_to_account_id, category_id, is_balance_adjustment';
const PAGE = 1000;
// Thousands of movements is the scale (backend skill §6): this is a safety stop, not a limit people meet.
const MAX_PAGES = 100;

interface ExportParams {
  locale: Locale;
  institutions: { id?: string | null; name: string }[];
}

async function readAllMovements(): Promise<ExportMovement[]> {
  const supabase = getSupabaseBrowserClient();
  const all: ExportMovement[] = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const { data, error } = await supabase
      .from('transactions')
      .select(EXPORT_MOVEMENT_COLUMNS)
      .order('date', { ascending: true })
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .range(page * PAGE, page * PAGE + PAGE - 1);
    if (error) throw error;
    const rows = (data ?? []) as unknown as ExportMovement[];
    all.push(...rows);
    if (rows.length < PAGE) break;
  }
  return all;
}

/**
 * Downloads every account (archived ones too) and every movement the person has, read fresh from
 * the database (RLS keeps it to their own), as one .xlsx. Returns the file name.
 */
export function useExportWorkbook() {
  return useMutation({
    mutationFn: async ({ locale, institutions }: ExportParams): Promise<string> => {
      const supabase = getSupabaseBrowserClient();
      const [accountsRes, categoriesRes, movements] = await Promise.all([
        supabase.from('accounts').select(EXPORT_ACCOUNT_COLUMNS).order('name', { ascending: true }),
        supabase.from('categories').select('id, name'),
        readAllMovements(),
      ]);
      if (accountsRes.error) throw accountsRes.error;
      if (categoriesRes.error) throw categoriesRes.error;

      const bankNames = new Map<string, string>();
      for (const inst of institutions) {
        if (inst.id) bankNames.set(inst.id, inst.name);
      }
      const categoryNames = new Map<string, string>();
      for (const c of (categoriesRes.data ?? []) as { id: string; name: string }[]) {
        categoryNames.set(c.id, c.name);
      }

      const today = rdDateOf(new Date().toISOString());
      const buffer = await buildExportWorkbookBuffer({
        locale,
        accounts: (accountsRes.data ?? []) as unknown as ExportAccount[],
        movements,
        bankNames,
        categoryNames,
        today,
      });
      const fileName = exportFileName(locale, today);
      saveXlsxBuffer(buffer, fileName);
      return fileName;
    },
  });
}
