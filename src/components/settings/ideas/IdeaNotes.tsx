'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Send } from 'lucide-react';
import { Button, Skeleton } from '@/components/atoms';
import { useIdeaNotes, usePostIdeaNote } from '@/hooks/useSuggestions';
import { useIsOnline } from '@/hooks/useIsOnline';
import { cn } from '@/lib/utils';
import { IDEA_NOTE_MAX, type IdeaNote, type IdeaSeat } from '@/features/suggestions/core/ideas';
import { useShortDate } from './IdeaCard';
import { useAutoHeight } from './useAutoHeight';

/** Who wrote a slip: "Tú", "Ana, de YBank" or plain "YBank". */
function useNoteAuthor() {
  const t = useTranslations('ideas.notes');
  return (note: IdeaNote) => {
    if (note.isMine) return t('you');
    if (note.role === 'ai') return t('ai');
    if (note.role === 'admin') {
      return note.authorName ? t('admin', { name: note.authorName }) : t('adminNoName');
    }
    return note.authorName;
  };
}

export interface IdeaNotesListProps {
  suggestionId: string;
  seat: IdeaSeat;
}

/** The notes on the back of a card, oldest first. Internal notes only reach the workshop. */
export function IdeaNotesList({ suggestionId, seat }: IdeaNotesListProps) {
  const t = useTranslations('ideas.notes');
  const author = useNoteAuthor();
  const date = useShortDate();
  const { data: notes, isLoading, isError, isFetching, refetch } = useIdeaNotes(suggestionId, seat);

  if (isLoading || (isError && isFetching)) {
    return (
      <div className="flex flex-col gap-3" aria-busy="true">
        <Skeleton className="h-4 w-32" />
        <Skeleton className="h-10 w-full" />
      </div>
    );
  }
  if (isError) {
    return (
      <div className="flex flex-col items-start gap-2">
        <p role="alert" data-testid="idea-notes-error" className="small text-debit">
          {t('loadError')}
        </p>
        <Button variant="secondary" size="sm" data-testid="idea-notes-retry" onClick={() => void refetch()}>
          {t('retry')}
        </Button>
      </div>
    );
  }
  if (!notes || notes.length === 0) {
    return <p className="small text-ink-3">{t('none')}</p>;
  }

  return (
    <ol className="flex flex-col gap-3" aria-label={t('title')}>
      {notes.map((note) => (
        <li
          key={note.id}
          data-testid="idea-note"
          data-role={note.role}
          data-mine={note.isMine ? 'true' : 'false'}
          data-internal={note.internal ? 'true' : 'false'}
          className={cn('y2-slip', note.isMine ? 'self-end' : 'self-start')}
        >
          <span
            data-testid="idea-note-signature"
            className="mb-0.5 flex flex-wrap items-center gap-x-1.5 caption text-[#55534a]"
          >
            {author(note) ? <b className="font-semibold text-[#0e0e10]">{author(note)}</b> : null}
            {date(note.createdAt)}
            {note.internal ? (
              <span className="rounded-chip border border-current px-1.5 font-semibold text-[#7a2e0e]">
                {t('internal')}
              </span>
            ) : null}
          </span>
          <p className="body whitespace-pre-line break-words">{note.body}</p>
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
  const fieldRef = useAutoHeight<HTMLTextAreaElement>(body);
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
          ref={fieldRef}
          id={fieldId}
          data-testid={testIdPrefix}
          rows={1}
          maxLength={IDEA_NOTE_MAX}
          value={body}
          placeholder={placeholder}
          onChange={(event) => {
            setBody(event.target.value);
            if (error) reset();
          }}
          className={cn(
            'max-h-[110px] w-full resize-none rounded-control border border-line-strong bg-[var(--idea-field)] px-3 py-[9px] body text-ink placeholder:text-ink-3 focus:border-action focus:outline-none',
            // The workshop writes longer answers, and its hint needs the room.
            seat === 'workshop' ? 'min-h-[88px]' : 'min-h-11',
          )}
        />
        <Button
          type="submit"
          size="md"
          data-testid={`${testIdPrefix}-send`}
          disabled={!canSend}
          loading={isPending}
          aria-label={isPending ? t('sending') : t('send')}
          className="size-11 shrink-0 px-0"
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
