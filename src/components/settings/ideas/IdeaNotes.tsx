'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Send } from 'lucide-react';
import { Button, Skeleton } from '@/components/atoms';
import { useIdeaNotes, usePostIdeaNote } from '@/hooks/useSuggestions';
import { useIsOnline } from '@/hooks/useIsOnline';
import { cn } from '@/lib/utils';
import { IDEA_NOTE_MAX, type IdeaNote, type IdeaSeat } from '@/features/suggestions/core/ideas';
import { useStampDate } from './IdeaCard';

/** Ruled paper: the back of the card is where people write to each other. */
export const RULED_PAPER: React.CSSProperties = {
  backgroundImage:
    'repeating-linear-gradient(to bottom, transparent 0, transparent 27px, var(--line) 27px, var(--line) 28px)',
  backgroundPositionY: '10px',
};

function useNoteHeader() {
  const t = useTranslations('ideas.notes');
  const stamp = useStampDate();
  return (note: IdeaNote) => {
    const date = stamp(note.createdAt);
    if (note.isMine) return t('you', { date });
    if (note.role === 'ai') return t('ai', { date });
    if (note.role === 'admin') {
      return note.authorName
        ? t('admin', { name: note.authorName.toUpperCase(), date })
        : t('adminNoName', { date });
    }
    return note.authorName ? `${note.authorName.toUpperCase()} · ${date}` : date;
  };
}

export interface IdeaNotesListProps {
  suggestionId: string;
  seat: IdeaSeat;
}

/** The notes on the back of a card, oldest first. Internal notes only reach the workshop. */
export function IdeaNotesList({ suggestionId, seat }: IdeaNotesListProps) {
  const t = useTranslations('ideas.notes');
  const header = useNoteHeader();
  const { data: notes, isLoading, isError } = useIdeaNotes(suggestionId, seat);

  if (isLoading) {
    return (
      <div className="flex flex-col gap-3" aria-busy="true">
        <Skeleton className="h-4 w-32" />
        <Skeleton className="h-10 w-full" />
      </div>
    );
  }
  if (isError) {
    return (
      <p role="alert" data-testid="idea-notes-error" className="small text-debit">
        {t('loadError')}
      </p>
    );
  }
  if (!notes || notes.length === 0) {
    return <p className="small text-ink-3">{t('none')}</p>;
  }

  return (
    <ol className="flex flex-col gap-4" aria-label={t('title')}>
      {notes.map((note) => (
        <li
          key={note.id}
          data-testid="idea-note"
          data-role={note.role}
          data-mine={note.isMine ? 'true' : 'false'}
          data-internal={note.internal ? 'true' : 'false'}
          className={cn(
            'flex flex-col gap-1',
            note.isMine && 'items-end text-right',
          )}
        >
          <span
            data-testid="idea-note-signature"
            className="flex items-center gap-2 font-mono text-[11px] tracking-[0.1em] text-ink-3"
          >
            {header(note)}
            {note.internal ? (
              <span className="rounded-chip border border-pending px-1.5 font-sans text-[10px] font-semibold tracking-normal text-pending">
                {t('internal')}
              </span>
            ) : null}
          </span>
          <p className="body text-ink whitespace-pre-line break-words leading-[28px]">{note.body}</p>
        </li>
      ))}
    </ol>
  );
}

export interface IdeaNoteFormProps {
  suggestionId: string;
  /** The workshop signs as YBank and can keep a note to itself. */
  seat: IdeaSeat;
  testIdPrefix: 'idea-reply' | 'workshop-note';
  label: string;
  placeholder: string;
  internalLabel?: string;
}

/** Writes the next line on the back of a card. */
export function IdeaNoteForm({
  suggestionId,
  seat,
  testIdPrefix,
  label,
  placeholder,
  internalLabel,
}: IdeaNoteFormProps) {
  const t = useTranslations('ideas.notes');
  const isOnline = useIsOnline();
  const [body, setBody] = useState('');
  const [internal, setInternal] = useState(false);
  const allowInternal = seat === 'workshop';
  const { mutate, isPending, error, reset } = usePostIdeaNote();
  const fieldId = `${testIdPrefix}-${suggestionId}`;
  const canSend = body.trim().length > 0 && isOnline && !isPending;

  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (!canSend) return;
        mutate(
          { suggestionId, seat, body: body.trim(), internal: allowInternal && internal },
          {
            onSuccess: () => {
              setBody('');
              setInternal(false);
            },
          },
        );
      }}
    >
      <label htmlFor={fieldId} className="sr-only">
        {label}
      </label>
      <div className="flex items-end gap-2">
        <textarea
          id={fieldId}
          data-testid={testIdPrefix}
          rows={2}
          maxLength={IDEA_NOTE_MAX}
          value={body}
          placeholder={placeholder}
          onChange={(event) => {
            setBody(event.target.value);
            if (error) reset();
          }}
          className="min-h-[56px] w-full resize-none rounded-control border border-line-strong bg-surface px-3 py-2 body text-ink placeholder:text-ink-3 focus:border-action focus:outline-none"
        />
        <Button
          type="submit"
          size="md"
          data-testid={`${testIdPrefix}-send`}
          disabled={!canSend}
          loading={isPending}
          loadingLabel={t('sending')}
          aria-label={t('send')}
          className="shrink-0 px-3"
        >
          <Send size={16} aria-hidden="true" />
        </Button>
      </div>
      {allowInternal && internalLabel ? (
        <label className="flex items-center gap-2 small text-ink-2">
          <input
            type="checkbox"
            data-testid="workshop-internal"
            checked={internal}
            onChange={(event) => setInternal(event.target.checked)}
            className="size-4 accent-[var(--action)]"
          />
          {internalLabel}
        </label>
      ) : null}
      {error ? (
        <p role="alert" data-testid={`${testIdPrefix}-error`} className="small text-debit">
          {error.message}
        </p>
      ) : null}
    </form>
  );
}
