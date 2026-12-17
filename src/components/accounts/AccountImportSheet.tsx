'use client';

import { useTranslations } from 'next-intl';
import { ChevronRight, FileDown, FileSpreadsheet } from 'lucide-react';
import { Sheet } from '@/components/organisms';

interface ImportChoiceProps {
  icon: React.ReactNode;
  title: string;
  hint: string;
  testId: string;
  onChoose: () => void;
}

/** One way in, said in words: the two icons it replaces looked alike and named nothing on a phone. */
function ImportChoice({ icon, title, hint, testId, onChoose }: ImportChoiceProps) {
  return (
    <li>
      <button
        type="button"
        data-testid={testId}
        onClick={onChoose}
        className="flex min-h-14 w-full items-center gap-3 py-3 text-left transition-colors duration-150 hover:bg-surface-sunk focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-action"
      >
        <span className="shrink-0 text-ink-2" aria-hidden>
          {icon}
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="body-strong text-ink">{title}</span>
          <span className="small text-ink-2">{hint}</span>
        </span>
        <ChevronRight size={16} strokeWidth={2} aria-hidden className="shrink-0 text-ink-3" />
      </button>
    </li>
  );
}

export interface AccountImportSheetProps {
  open: boolean;
  onClose: () => void;
  /** The card in focus, whose statement the first choice imports. */
  accountName: string;
  onImportStatement: () => void;
  onImportSheet: () => void;
}

/**
 * Everything Cuentas imports, in one place (audit M10): a statement for the card in focus, or
 * several accounts from a spreadsheet. Each choice closes the sheet and goes on as before.
 */
export function AccountImportSheet({
  open,
  onClose,
  accountName,
  onImportStatement,
  onImportSheet,
}: AccountImportSheetProps) {
  const t = useTranslations('cards.importChoices');

  return (
    <Sheet open={open} onClose={onClose} title={t('title')} size="sm">
      <ul className="flex flex-col divide-y divide-line" data-testid="accounts-import-choices">
        <ImportChoice
          icon={<FileDown size={20} strokeWidth={2} />}
          title={t('statement', { name: accountName })}
          hint={t('statementHint')}
          testId="accounts-import-statement"
          onChoose={() => {
            // The file picker opens from this tap: browsers only allow it inside the person's gesture.
            onImportStatement();
            onClose();
          }}
        />
        <ImportChoice
          icon={<FileSpreadsheet size={20} strokeWidth={2} />}
          title={t('sheet')}
          hint={t('sheetHint')}
          testId="accounts-import-sheet"
          onChoose={() => {
            onClose();
            onImportSheet();
          }}
        />
      </ul>
    </Sheet>
  );
}
