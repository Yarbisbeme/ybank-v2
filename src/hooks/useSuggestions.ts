'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getSupabaseBrowserClient } from '@/shared/supabase/browser';
import { useProfile } from '@/hooks/useCatalogs';
import { useErrorText } from '@/i18n/use-error-text';
import { suggestionKeys } from '@/lib/suggestion-keys';
import {
  parseIdeaRows,
  parseNoteRows,
  type Idea,
  type IdeaKind,
  type IdeaNote,
  type IdeaSeat,
  type IdeaStatus,
} from '@/features/suggestions/core/ideas';

// The functions of migration 20261213100000_suggestions are not in the generated types yet
// (db:types runs against the linked project once the migration is applied there).
type Rpc = (fn: string, args?: Record<string, unknown>) => PromiseLike<{
  data: unknown;
  error: { message?: string | null; details?: string | null } | null;
}>;
const rpc: Rpc = (fn, args) =>
  getSupabaseBrowserClient().rpc(fn as never, args as never) as unknown as ReturnType<Rpc>;

function useUserId(): string | undefined {
  const { data: profile } = useProfile();
  return (profile as { id?: string } | undefined)?.id;
}

/** Whether the signed-in person runs the workshop (public.app_admins). */
export function useIsIdeasAdmin() {
  const userId = useUserId();
  const { dbError } = useErrorText();
  return useQuery({
    queryKey: suggestionKeys.admin(userId),
    enabled: Boolean(userId),
    staleTime: 1000 * 60 * 30,
    queryFn: async () => {
      const { data, error } = await rpc('is_app_admin');
      if (error) throw dbError(error);
      return data === true;
    },
  });
}

/** The person's own cards, newest first. */
export function useMyIdeas() {
  const userId = useUserId();
  const { dbError } = useErrorText();
  return useQuery({
    queryKey: suggestionKeys.mine(userId),
    enabled: Boolean(userId),
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    queryFn: async (): Promise<Idea[]> => {
      const { data, error } = await rpc('my_suggestions');
      if (error) throw dbError(error);
      return parseIdeaRows(data);
    },
  });
}

/** The workshop's list: every card, for the admin only. */
export function useWorkshopIdeas(enabled: boolean) {
  const userId = useUserId();
  const { dbError } = useErrorText();
  return useQuery({
    queryKey: suggestionKeys.workshop(userId),
    enabled: Boolean(userId) && enabled,
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    queryFn: async (): Promise<Idea[]> => {
      const { data, error } = await rpc('admin_list_suggestions');
      if (error) throw dbError(error);
      return parseIdeaRows(data);
    },
  });
}

export function useIdeaNotes(suggestionId: string | null, seat: IdeaSeat) {
  const { dbError } = useErrorText();
  return useQuery({
    queryKey: suggestionKeys.notes(suggestionId ?? '', seat),
    enabled: Boolean(suggestionId),
    staleTime: 0,
    queryFn: async (): Promise<IdeaNote[]> => {
      const { data, error } = await rpc('suggestion_notes', {
        p_suggestion_id: suggestionId,
        p_workshop: seat === 'workshop',
      });
      if (error) throw dbError(error);
      return parseNoteRows(data);
    },
  });
}

export interface SubmitIdeaInput {
  kind: IdeaKind;
  title: string;
  body: string;
  /** Kept with the draft until it is handed in: a retry or a double tap hands in one card. */
  clientId: string;
}

export function useSubmitIdea() {
  const queryClient = useQueryClient();
  const { dbError } = useErrorText();
  return useMutation({
    mutationFn: async (input: SubmitIdeaInput) => {
      const { data, error } = await rpc('submit_suggestion', {
        p_kind: input.kind,
        p_title: input.title,
        p_body: input.body,
        p_client_id: input.clientId,
      });
      if (error) throw dbError(error);
      return data as string;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: suggestionKeys.all }),
  });
}

export function usePostIdeaNote() {
  const queryClient = useQueryClient();
  const { dbError } = useErrorText();
  return useMutation({
    mutationFn: async (input: { suggestionId: string; seat: IdeaSeat; body: string; internal?: boolean }) => {
      const { error } = await rpc('post_suggestion_message', {
        p_suggestion_id: input.suggestionId,
        p_body: input.body,
        p_internal: input.internal ?? false,
        p_workshop: input.seat === 'workshop',
      });
      if (error) throw dbError(error);
    },
    onSuccess: (_data, input) => {
      void queryClient.invalidateQueries({ queryKey: suggestionKeys.notes(input.suggestionId, input.seat) });
      void queryClient.invalidateQueries({ queryKey: suggestionKeys.all });
    },
  });
}

/** Opening the back clears the card's unread mark at once, then tells the database. */
export function useMarkIdeaRead() {
  const queryClient = useQueryClient();
  const userId = useUserId();
  return useMutation({
    mutationFn: async ({ suggestionId, seat }: { suggestionId: string; seat: IdeaSeat }) => {
      const { error } = await rpc('mark_suggestion_read', {
        p_suggestion_id: suggestionId,
        p_workshop: seat === 'workshop',
      });
      if (error) throw new Error(error.message ?? 'mark_suggestion_read');
    },
    onMutate: ({ suggestionId, seat }) => {
      // Only the seat that read the card loses its mark.
      const key = seat === 'workshop' ? suggestionKeys.workshop(userId) : suggestionKeys.mine(userId);
      queryClient.setQueryData<Idea[]>(key, (list) =>
        list?.map((i) => (i.id === suggestionId ? { ...i, unreadCount: 0 } : i)),
      );
    },
    onError: () => queryClient.invalidateQueries({ queryKey: suggestionKeys.all }),
  });
}

/**
 * The deck finished punching: those stages count as seen, in the database and in the cached list,
 * so opening the tab again does not punch them a second time. The deck calls it once the punch
 * animation is over, so changing the cache does not cut it short.
 */
export function useMarkIdeasSeen() {
  const queryClient = useQueryClient();
  const userId = useUserId();
  return useMutation({
    mutationFn: async () => {
      const { error } = await rpc('mark_suggestions_seen');
      if (error) throw new Error(error.message ?? 'mark_suggestions_seen');
    },
    onSuccess: () => {
      queryClient.setQueryData<Idea[]>(suggestionKeys.mine(userId), (list) =>
        list?.map((i) => ({ ...i, seenStatus: i.status })),
      );
    },
  });
}

export function useWithdrawIdea() {
  const queryClient = useQueryClient();
  const { dbError } = useErrorText();
  return useMutation({
    mutationFn: async (suggestionId: string) => {
      const { error } = await rpc('withdraw_suggestion', { p_suggestion_id: suggestionId });
      if (error) throw dbError(error);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: suggestionKeys.all }),
  });
}

export function useStampIdea() {
  const queryClient = useQueryClient();
  const { dbError } = useErrorText();
  return useMutation({
    mutationFn: async (input: { suggestionId: string; status: IdeaStatus; declineReason?: string; shippedPath?: string }) => {
      const { error } = await rpc('set_suggestion_status', {
        p_suggestion_id: input.suggestionId,
        p_status: input.status,
        p_decline_reason: input.declineReason ?? null,
        p_shipped_path: input.shippedPath ?? null,
      });
      if (error) throw dbError(error);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: suggestionKeys.all }),
  });
}
