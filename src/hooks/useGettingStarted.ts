'use client';

import { useCallback, useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getSupabaseBrowserClient } from '@/shared/supabase/browser';
import { dbErrorText } from '@/shared/supabase/errors';
import { useProfile } from '@/hooks/useCatalogs';
import {
  GETTING_STARTED_STEPS,
  doneSteps,
  gettingStartedView,
  parseGettingStartedRow,
  withMark,
  type GettingStartedProgress,
  type GettingStartedStep,
} from '@/lib/getting-started';
import { gettingStartedKeys } from '@/lib/getting-started-keys';

interface StoredState {
  hidden: boolean;
  lastSeen: GettingStartedStep[] | null;
}

const EMPTY: StoredState = { hidden: false, lastSeen: null };
// Hiding the list or bringing it back tells every reader on the page at once.
const HIDDEN_CHANGED = 'ybank:getting-started-hidden';
const storageKey = (userId: string) => `ybank:getting-started:${userId}`;

function readStored(userId: string | undefined): StoredState {
  if (!userId || typeof window === 'undefined') return EMPTY;
  try {
    const raw = window.localStorage.getItem(storageKey(userId));
    if (!raw) return EMPTY;
    const parsed = JSON.parse(raw) as Partial<StoredState>;
    const lastSeen = Array.isArray(parsed.lastSeen)
      ? parsed.lastSeen.filter((id): id is GettingStartedStep => GETTING_STARTED_STEPS.includes(id as GettingStartedStep))
      : null;
    return { hidden: parsed.hidden === true, lastSeen };
  } catch {
    return EMPTY;
  }
}

function writeStored(userId: string | undefined, state: StoredState) {
  if (!userId || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(storageKey(userId), JSON.stringify(state));
  } catch {
    // storage blocked: the list still works for this visit
  }
}

/** "Ver la guía" (Ajustes › Perfil) brings the list back, even when it is not on screen. */
export function unhideGettingStarted() {
  if (typeof window === 'undefined') return;
  try {
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (!key?.startsWith('ybank:getting-started:')) continue;
      const parsed = JSON.parse(window.localStorage.getItem(key) ?? '{}') as Partial<StoredState>;
      window.localStorage.setItem(key, JSON.stringify({ ...parsed, hidden: false }));
    }
    window.dispatchEvent(new Event(HIDDEN_CHANGED));
  } catch {
    // storage blocked: nothing was hidden on this device
  }
}

function useProgressQuery(userId: string | undefined) {
  return useQuery({
    queryKey: gettingStartedKeys.progress(userId),
    enabled: Boolean(userId),
    staleTime: 0,
    refetchOnMount: 'always',
    queryFn: async (): Promise<GettingStartedProgress | null> => {
      const { data, error } = await getSupabaseBrowserClient().rpc(
        'getting_started_progress' as never,
      );
      if (error) throw new Error(dbErrorText(error));
      const row = (data as Record<string, unknown>[] | Record<string, unknown> | null) ?? null;
      return parseGettingStartedRow(Array.isArray(row) ? row[0] : row);
    },
  });
}

/** Whether the person hid the list on this device, kept in step with "Ocultar" and "Ver la guía". */
function useHidden(userId: string | undefined): boolean {
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    if (!userId) return;
    const sync = () => setHidden(readStored(userId).hidden);
    sync();
    window.addEventListener(HIDDEN_CHANGED, sync);
    return () => window.removeEventListener(HIDDEN_CHANGED, sync);
  }, [userId]);
  return hidden;
}

/**
 * Inicio's other invitations (add a card, set a goal, add a movement) wait while "Primeros pasos"
 * still has steps left (owner 2026-12-17: one invitation at a time). Until the progress arrives the
 * list is assumed to lead, so a button never shows and then vanishes; it fades in instead. Only reads:
 * what was seen done, which drives the list's animation, is left to the list itself.
 */
export function useGettingStartedGuiding(): boolean {
  const { data: profile } = useProfile();
  const userId = (profile as { id?: string } | undefined)?.id;
  const progress = useProgressQuery(userId);
  const hidden = useHidden(userId);
  if (hidden || progress.isError) return false;
  if (progress.isPending) return true;
  const view = gettingStartedView({ progress: progress.data ?? null, lastSeen: null, hidden: false });
  return view.kind === 'list';
}

/**
 * "Primeros pasos": the progress comes from Postgres (getting_started_progress), read again every
 * time Inicio opens, so a step done elsewhere is ticked on return. What was already seen done and
 * whether the person hid the list stay on this device, per user.
 */
export function useGettingStarted() {
  const { data: profile } = useProfile();
  const userId = (profile as { id?: string } | undefined)?.id;

  const queryClient = useQueryClient();
  const queryKey = gettingStartedKeys.progress(userId);
  const progress = useProgressQuery(userId);

  // Tick or untick a step by hand. The circle changes at once; if the database refuses, it goes
  // back and the caller says why. A step done for real is never sent (it cannot be unmarked).
  const mark = useMutation({
    mutationFn: async ({ id, on }: { id: GettingStartedStep; on: boolean }) => {
      const { data, error } = await getSupabaseBrowserClient().rpc(
        'set_getting_started_mark' as never,
        { p_step: id, p_done: on } as never,
      );
      if (error) throw new Error(dbErrorText(error));
      return data as unknown as string[] | null;
    },
    onMutate: async ({ id, on }) => {
      await queryClient.cancelQueries({ queryKey });
      const before = queryClient.getQueryData<GettingStartedProgress | null>(queryKey);
      if (before) queryClient.setQueryData(queryKey, { ...before, marked: withMark(before.marked, id, on) });
      return { before };
    },
    onError: (_error, _vars, context) => {
      if (context?.before) queryClient.setQueryData(queryKey, context.before);
    },
    onSuccess: (marked) => {
      queryClient.setQueryData<GettingStartedProgress | null>(queryKey, (current) =>
        current ? { ...current, marked: parseGettingStartedRow({ marked })?.marked ?? [] } : current,
      );
    },
  });

  // Read once per user: what was seen at the start of this visit decides what animates now.
  const [stored, setStored] = useState<StoredState>(EMPTY);
  const [visitSeen, setVisitSeen] = useState<StoredState['lastSeen']>(null);
  const [loadedFor, setLoadedFor] = useState<string | undefined>(undefined);
  if (userId && loadedFor !== userId) {
    const initial = readStored(userId);
    setLoadedFor(userId);
    setStored(initial);
    setVisitSeen(initial.lastSeen);
  }

  const view = gettingStartedView({
    progress: progress.isError ? null : progress.data ?? null,
    lastSeen: visitSeen,
    hidden: stored.hidden,
  });

  // Remember what is done now, so the next visit animates only what is new.
  const doneNow = progress.data ? doneSteps(progress.data) : null;
  const doneKey = doneNow?.join(',') ?? null;
  useEffect(() => {
    if (!userId || doneKey === null) return;
    const next = { ...readStored(userId), lastSeen: doneKey ? (doneKey.split(',') as GettingStartedStep[]) : [] };
    writeStored(userId, next);
  }, [userId, doneKey]);

  const setHidden = useCallback(
    (hidden: boolean) => {
      const next = { ...readStored(userId), hidden };
      writeStored(userId, next);
      setStored(next);
      window.dispatchEvent(new Event(HIDDEN_CHANGED));
    },
    [userId],
  );

  return { view, setHidden, setMark: mark.mutateAsync };
}
