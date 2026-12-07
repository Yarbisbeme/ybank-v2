import {
  SpreadsheetReadError,
  detectFileFormat,
  readSpreadsheetFile,
} from '@/features/statements/browser/read-spreadsheet';
import { extractAccountImportRows } from '../core/parse-rows';
import { AccountImportParseError, type ImportAccountRowInput } from '../core/types';

/** Reads an uploaded .xlsx accounts workbook completely in memory using SheetJS CE. */
export async function readAccountsImportFile(file: File): Promise<ImportAccountRowInput[]> {
  if (detectFileFormat(file.name) !== 'xlsx') {
    throw new AccountImportParseError('unsupported_format');
  }

  try {
    const workbook = await readSpreadsheetFile(file);
    return extractAccountImportRows(workbook.sheets);
  } catch (error) {
    if (error instanceof AccountImportParseError) {
      throw error;
    }
    if (error instanceof SpreadsheetReadError) {
      if (error.code === 'empty_file') {
        throw new AccountImportParseError('empty_rows');
      }
      if (error.code === 'unsupported_format' || error.code === 'pdf_not_supported_yet') {
        throw new AccountImportParseError('unsupported_format');
      }
      throw new AccountImportParseError('unreadable_file');
    }
    throw new AccountImportParseError('unreadable_file');
  }
}
