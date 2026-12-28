import {
  SpreadsheetReadError,
  detectFileFormat,
  readSpreadsheetFile,
} from '@/features/statements/browser/read-spreadsheet';
import { extractWorkbookImport } from '../core/parse-rows';
import { AccountImportParseError, type WorkbookImportInput } from '../core/types';

/** Reads both sheets of an uploaded template (Cuentas and Movimientos) in memory, with SheetJS CE. */
export async function readWorkbookImportFile(file: File): Promise<WorkbookImportInput> {
  if (detectFileFormat(file.name) !== 'xlsx') {
    throw new AccountImportParseError('unsupported_format');
  }

  try {
    const workbook = await readSpreadsheetFile(file);
    return extractWorkbookImport(workbook.sheets);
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
