'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { ChevronUp, Hash, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';
import { CategoryChip } from '@/components/atoms';
import { filterAvailableTags, findExactTagMatch } from './tag-input';
import { describedBy, useFieldControl } from './Field';

export interface TagOption {
  id: string;
  name: string;
}

export interface TagInputProps {
  availableTags: TagOption[];
  selectedTagIds: string[];
  onChange: (ids: string[]) => void;
  onCreateTag?: (name: string) => void;
  placeholder?: string;
  disabled?: boolean;
  id?: string;
  'aria-label'?: string;
  className?: string;
}

/** Multi-tag combobox composed from CategoryChip atoms and an accessible suggestion list. */
export function TagInput({
  availableTags,
  selectedTagIds,
  onChange,
  onCreateTag,
  placeholder: placeholderProp,
  disabled = false,
  id,
  'aria-label': ariaLabel,
  className,
}: TagInputProps) {
  const tc = useTranslations('common');
  const placeholder = placeholderProp ?? tc('addTags');
  const generatedId = useId();
  const inputId = id ?? `tag-input-${generatedId}`;
  const listboxId = `${inputId}-listbox`;
  // Inside a Field the visible label names the field; the placeholder is only a fallback.
  const field = useFieldControl(inputId);
  const ownLabel = ariaLabel ?? (field ? undefined : placeholder);

  const [inputValue, setInputValue] = useState('');
  const [isOpen, setIsOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);

  const wrapperRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const selectedTags = availableTags.filter((tag) =>
    selectedTagIds.includes(tag.id),
  );
  const trimmed = inputValue.trim();

  const filteredTags = filterAvailableTags(availableTags, selectedTagIds, trimmed);
  const exactMatch = findExactTagMatch(availableTags, trimmed);
  const canCreate = Boolean(onCreateTag && trimmed && !exactMatch);
  const totalOptions = filteredTags.length + (canCreate ? 1 : 0);
  const safeHighlight =
    highlightedIndex >= 0 && highlightedIndex < totalOptions
      ? highlightedIndex
      : totalOptions > 0
        ? 0
        : -1;

  const showDropdown = isOpen && totalOptions > 0 && !disabled;

  useEffect(() => {
    const handleOutside = (event: PointerEvent) => {
      if (
        wrapperRef.current &&
        !wrapperRef.current.contains(event.target as Node)
      ) {
        setIsOpen(false);
        setHighlightedIndex(-1);
        if (document.activeElement === inputRef.current) {
          inputRef.current?.blur();
        }
      }
    };

    document.addEventListener('pointerdown', handleOutside);
    return () => document.removeEventListener('pointerdown', handleOutside);
  }, []);

  const handleSelect = (tagId: string) => {
    if (!selectedTagIds.includes(tagId)) {
      onChange([...selectedTagIds, tagId]);
    }
    setInputValue('');
    setHighlightedIndex(0);
    inputRef.current?.focus();
  };

  const handleRemove = (tagId: string) => {
    onChange(selectedTagIds.filter((idValue) => idValue !== tagId));
  };

  const handleCreate = () => {
    if (!trimmed || !onCreateTag) {
      return;
    }
    onCreateTag(trimmed);
    setInputValue('');
    setHighlightedIndex(0);
    inputRef.current?.focus();
  };

  const handleDismissMobile = () => {
    setIsOpen(false);
    setHighlightedIndex(-1);
    inputRef.current?.blur();
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (disabled) {
      return;
    }

    if (event.key === 'ArrowDown' && totalOptions > 0) {
      event.preventDefault();
      setIsOpen(true);
      setHighlightedIndex((safeHighlight + 1) % totalOptions);
      return;
    }

    if (event.key === 'ArrowUp' && totalOptions > 0) {
      event.preventDefault();
      setIsOpen(true);
      setHighlightedIndex((safeHighlight - 1 + totalOptions) % totalOptions);
      return;
    }

    if (event.key === 'Escape') {
      setIsOpen(false);
      setHighlightedIndex(-1);
      return;
    }

    if (event.key === 'Enter' || event.key === ',') {
      if (event.key === ',' && !trimmed) {
        return;
      }
      event.preventDefault();

      if (showDropdown && safeHighlight >= 0) {
        if (safeHighlight < filteredTags.length) {
          handleSelect(filteredTags[safeHighlight].id);
          return;
        }
        if (canCreate) {
          handleCreate();
          return;
        }
      }

      if (exactMatch && !selectedTagIds.includes(exactMatch.id)) {
        handleSelect(exactMatch.id);
      } else if (canCreate) {
        handleCreate();
      }
      return;
    }

    if (
      event.key === 'Backspace' &&
      !inputValue &&
      selectedTagIds.length > 0
    ) {
      onChange(selectedTagIds.slice(0, -1));
    }
  };

  const activeDescendant =
    showDropdown && safeHighlight >= 0
      ? `${listboxId}-opt-${safeHighlight}`
      : undefined;

  return (
    <div
      ref={wrapperRef}
      onBlur={(e) => {
        if (!wrapperRef.current?.contains(e.relatedTarget as Node | null)) {
          setIsOpen(false);
          setHighlightedIndex(-1);
        }
      }}
      className={cn('relative w-full', className)}
    >
      <div
        onMouseDown={(e) => {
          if (e.target === e.currentTarget && !disabled) {
            e.preventDefault();
            inputRef.current?.focus();
          }
        }}
        className={cn(
          'flex min-h-10 w-full flex-wrap items-center gap-1.5 rounded-control border border-line-strong bg-surface px-2.5 py-1.5 transition-colors duration-150 focus-within:border-action cursor-text',
          disabled && 'opacity-50 cursor-not-allowed',
        )}
      >
        {selectedTags.map((tag) => (
          <CategoryChip
            key={tag.id}
            label={tag.name}
            icon={<Hash size={12} strokeWidth={2} />}
            disabled={disabled}
            onRemove={disabled ? undefined : () => handleRemove(tag.id)}
          />
        ))}

        <input
          ref={inputRef}
          id={inputId}
          type="text"
          role="combobox"
          disabled={disabled}
          aria-label={ownLabel}
          aria-describedby={describedBy(field?.messageId)}
          aria-expanded={showDropdown}
          aria-controls={listboxId}
          aria-autocomplete="list"
          aria-activedescendant={activeDescendant}
          value={inputValue}
          placeholder={selectedTags.length === 0 ? placeholder : ''}
          onFocus={() => setIsOpen(true)}
          onChange={(e) => {
            setInputValue(e.target.value);
            setIsOpen(true);
            setHighlightedIndex(0);
          }}
          onKeyDown={handleKeyDown}
          className="flex-1 min-w-24 bg-transparent border-none outline-none body text-ink placeholder:text-ink-2 focus:outline-none disabled:cursor-not-allowed"
        />

        {showDropdown ? (
          <button
            type="button"
            tabIndex={-1}
            aria-label={tc('closeOptions')}
            onPointerDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            onClick={handleDismissMobile}
            className="ml-auto inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-chip text-ink-2 hover:bg-surface-sunk hover:text-ink transition-colors cursor-pointer"
          >
            <ChevronUp size={16} strokeWidth={2} />
          </button>
        ) : null}
      </div>

      {showDropdown ? (
        <ul
          id={listboxId}
          role="listbox"
          aria-multiselectable="true"
          aria-label={tc('suggestedTags')}
          className="absolute left-0 top-full mt-1.5 w-full max-h-48 overflow-y-auto rounded-panel border border-line-strong bg-surface-raised py-1 shadow-overlay z-dropdown"
        >
          {filteredTags.map((tag, index) => (
            <li
              key={tag.id}
              id={`${listboxId}-opt-${index}`}
              role="option"
              aria-selected={false}
              data-highlighted={index === safeHighlight || undefined}
              onMouseEnter={() => setHighlightedIndex(index)}
              // Choose on click (a tap, never a swipe), so a finger can scroll the list.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => handleSelect(tag.id)}
              className={cn(
                'flex items-center gap-2 px-3 py-2 cursor-pointer transition-colors duration-150',
                index === safeHighlight && 'bg-surface-sunk',
              )}
            >
              <Hash size={14} strokeWidth={2} className="text-ink-2 shrink-0" />
              <span className="body text-ink">{tag.name}</span>
            </li>
          ))}

          {canCreate ? (
            <li
              id={`${listboxId}-opt-${filteredTags.length}`}
              role="option"
              aria-selected={false}
              data-testid="tag-create-option"
              data-highlighted={safeHighlight === filteredTags.length || undefined}
              onMouseEnter={() => setHighlightedIndex(filteredTags.length)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={handleCreate}
              className={cn(
                'flex items-center gap-2 px-3 py-2 cursor-pointer border-t border-line text-action transition-colors duration-150',
                safeHighlight === filteredTags.length && 'bg-surface-sunk',
              )}
            >
              <Plus size={14} strokeWidth={2} className="shrink-0" />
              <span className="label">{tc('createTag', { name: trimmed })}</span>
            </li>
          ) : null}
        </ul>
      ) : null}
    </div>
  );
}
