'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { WifiOff } from 'lucide-react';
import { Button } from '@/components/atoms';
import { useIsOnline } from '@/hooks/useIsOnline';
import { useSubmitIdea } from '@/hooks/useSuggestions';
import { cn } from '@/lib/utils';
import {
  IDEA_BODY_MAX,
  IDEA_KINDS,
  IDEA_TITLE_MAX,
  titleProblem,
  type IdeaKind,
} from '@/features/suggestions/core/ideas';
import { useAutoHeight } from './useAutoHeight';

const KIND_SWATCH: Record<IdeaKind, string> = {
  idea: 'var(--card-ultramar)',
  improvement: 'var(--card-menta)',
  problem: 'var(--card-coral)',
};

const TITLE_MESSAGE = {
  empty: 'composer.titleEmpty',
  short: 'composer.titleShort',
  long: 'composer.titleLong',
} as const;

function newClientId() {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}`;
}

export interface IdeaComposerProps {
  /** Called once the card is handed in, so the deck can show it on top. */
  onHandedIn?: () => void;
}

/**
 * A blank card to fill in. On "Entregar ficha" it slides up into the deck; if the database says
 * no, it comes back with what the person wrote.
 */
export function IdeaComposer({ onHandedIn }: IdeaComposerProps) {
  const t = useTranslations('ideas');
  const isOnline = useIsOnline();
  const [kind, setKind] = useState<IdeaKind>('idea');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [tried, setTried] = useState(false);
  // One id per draft: a retry or a double tap hands in the same card.
  const [clientId, setClientId] = useState(newClientId);
  const { mutate, isPending, error, reset } = useSubmitIdea();

  const titleRef = useAutoHeight<HTMLTextAreaElement>(title);
  const problem = titleProblem(title);
  const titleError = tried && problem ? t(TITLE_MESSAGE[problem]) : undefined;

  const handIn = () => {
    setTried(true);
    if (problem || !isOnline || isPending) return;
    mutate(
      { kind, title: title.trim(), body: body.trim(), clientId },
      {
        onSuccess: () => {
          setTitle('');
          setBody('');
          setKind('idea');
          setTried(false);
          setClientId(newClientId());
          onHandedIn?.();
        },
      },
    );
  };

  const edited = () => {
    if (error) reset();
  };

  return (
    <form
      data-testid="idea-composer"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        handIn();
      }}
      className={cn(
        'relative w-full overflow-hidden rounded-card border border-[var(--idea-edge)] bg-[var(--idea-paper)] shadow-card-flat transition-[transform,opacity] duration-300 ease-[var(--ease-standard)]',
        isPending && 'motion-safe:-translate-y-3 opacity-60',
      )}
    >
      <fieldset className="border-b-2 border-dashed border-line-strong px-4 pt-4 pb-3">
        <legend className="sr-only">{t('kindLegend')}</legend>
        <div role="radiogroup" aria-label={t('kindLegend')} className="flex flex-wrap gap-2">
          {IDEA_KINDS.map((option) => {
            const selected = option === kind;
            return (
              <button
                key={option}
                type="button"
                role="radio"
                aria-checked={selected}
                data-testid={`idea-kind-${option}`}
                onClick={() => {
                  setKind(option);
                  edited();
                }}
                className={cn(
                  'inline-flex items-center gap-2 rounded-chip border px-3 py-1.5 small transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2',
                  selected
                    ? 'border-ink bg-ink text-canvas font-semibold'
                    : 'border-line-strong text-ink-2 hover:bg-surface-sunk hover:text-ink',
                )}
              >
                <span
                  aria-hidden="true"
                  className="size-2.5 rounded-full"
                  style={{ background: KIND_SWATCH[option] }}
                />
                {t(`kinds.${option}`)}
              </button>
            );
          })}
        </div>
      </fieldset>

      <div className="flex flex-col gap-4 px-5 pt-4 pb-5">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="idea-title" className="label text-ink-2">
            {t('composer.titleLabel')}
          </label>
          {/* One sentence, but it wraps: on a phone the question and most titles need two lines. */}
          <textarea
            ref={titleRef}
            id="idea-title"
            rows={1}
            data-testid="idea-title"
            value={title}
            maxLength={IDEA_TITLE_MAX + 20}
            placeholder={t('composer.titlePlaceholder')}
            aria-invalid={titleError ? true : undefined}
            aria-describedby={titleError ? 'idea-title-error' : undefined}
            onChange={(event) => {
              setTitle(event.target.value.replace(/\s*\n\s*/g, ' '));
              edited();
            }}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
              event.preventDefault();
              handIn();
            }}
            className={cn(
              'block min-h-[57px] w-full resize-none overflow-hidden border-0 border-b bg-transparent pb-1.5 font-display text-[20px] font-extrabold leading-[25px] md:min-h-8 text-ink placeholder:font-semibold placeholder:text-ink-3 focus:outline-none',
              titleError ? 'border-debit' : 'border-line-strong focus:border-action',
            )}
          />
          {titleError ? (
            <p id="idea-title-error" role="alert" data-testid="idea-title-error" className="small text-debit">
              {titleError}
            </p>
          ) : null}
        </div>

        <div className="flex flex-col gap-1.5">
          <div className="flex items-baseline justify-between gap-3">
            <label htmlFor="idea-body" className="label text-ink-2">
              {t('composer.bodyLabel')}
            </label>
            <span
              data-testid="idea-count"
              aria-live="polite"
              className={cn(
                'font-mono text-[12px]',
                body.length >= IDEA_BODY_MAX ? 'text-pending font-semibold' : 'text-ink-3',
              )}
            >
              {t('composer.count', { count: body.length, max: IDEA_BODY_MAX })}
            </span>
          </div>
          <textarea
            id="idea-body"
            data-testid="idea-body"
            maxLength={IDEA_BODY_MAX}
            value={body}
            placeholder={t('composer.bodyPlaceholder')}
            aria-describedby="idea-body-hint"
            onChange={(event) => {
              setBody(event.target.value);
              edited();
            }}
            className="h-[140px] w-full resize-none border-0 bg-transparent body y2-ruled lg:h-[196px] text-ink placeholder:text-ink-3 focus:outline-none"
          />
          <p id="idea-body-hint" className="small text-ink-3">
            {t('composer.privacy')}
          </p>
        </div>

        {error ? (
          <p role="alert" data-testid="idea-error" className="small text-debit">
            {error.message}
          </p>
        ) : null}

        {!isOnline ? (
          <p data-testid="idea-offline" role="status" className="flex items-center gap-2 small text-pending">
            <WifiOff size={14} aria-hidden="true" />
            {t('composer.offline')}
          </p>
        ) : null}

        <Button
          type="submit"
          data-testid="idea-submit"
          disabled={!isOnline}
          loading={isPending}
          loadingLabel={t('composer.submitting')}
          className="self-start"
        >
          {t('composer.submit')}
        </Button>
      </div>
    </form>
  );
}
