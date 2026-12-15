'use client';

import { X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';
import { IconButton, type CurrencyCode } from '@/components/atoms';
import { AmountInput } from './AmountInput';
import { TextInput } from './Field';
import { SearchSelect } from './SearchSelect';
import type { SearchSelectOption } from './search-select';

export interface SplitRowItem {
  id: string;
  name: string;
  categoryId: string;
  amount: string;
}

export interface SplitRowProps {
  item: SplitRowItem;
  categoryOptions: SearchSelectOption[];
  currency?: CurrencyCode;
  canRemove?: boolean;
  onChange: (patch: Partial<Omit<SplitRowItem, 'id'>>) => void;
  onRemove: () => void;
  onAmountEnter?: () => void;
  className?: string;
  /** Test id of the row; its fields take `-name`, `-category`, `-amount` and `-remove`. */
  testId?: string;
}

/** Single itemized receipt split row combining concept, category, and amount. */
export function SplitRow({
  item,
  categoryOptions,
  currency = 'DOP',
  canRemove = true,
  onChange,
  onRemove,
  onAmountEnter,
  className,
  testId,
}: SplitRowProps) {
  const t = useTranslations('movementForm.splitSection');
  return (
    <div
      data-testid={testId}
      className={cn(
        'grid grid-cols-1 md:grid-cols-12 gap-2 md:gap-3 items-center py-2.5 border-b border-line last:border-b-0',
        className,
      )}
    >
      <div className="md:col-span-5" data-testid={testId && `${testId}-name`}>
        <TextInput
          value={item.name}
          placeholder={t('itemPlaceholder')}
          aria-label={t('itemName')}
          onChange={(e) => onChange({ name: e.target.value })}
        />
      </div>

      <div className="md:col-span-4" data-testid={testId && `${testId}-category`}>
        <SearchSelect
          options={categoryOptions}
          value={item.categoryId}
          placeholder={t('categoryPlaceholder')}
          aria-label={t('itemCategory')}
          onChange={(categoryId) => onChange({ categoryId })}
        />
      </div>

      <div className="md:col-span-3 flex items-center gap-2">
        <div className="flex-1" data-testid={testId && `${testId}-amount`}>
          <AmountInput
            value={item.amount}
            currency={currency}
            aria-label={t('itemAmount')}
            onChange={(amount) => onChange({ amount })}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && onAmountEnter) {
                e.preventDefault();
                onAmountEnter();
              }
            }}
          />
        </div>

        <IconButton
          variant="ghost"
          size="sm"
          data-testid={testId && `${testId}-remove`}
          disabled={!canRemove}
          aria-label={t('removeItem')}
          onClick={onRemove}
        >
          <X size={16} strokeWidth={2} />
        </IconButton>
      </div>
    </div>
  );
}
