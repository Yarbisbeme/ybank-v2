-- The app caches accounts and movements in the browser (TanStack, fresh for an hour) and only
-- refreshed them after the user's own edits. While the app stayed open, movements written by the
-- server (bank email ingestion) or from another device stayed invisible: moving between screens or
-- coming back to the tab did not ask the server again (a full reload did). See e2e spec 20.
--
-- my_data_version(): one cheap value that changes whenever the user's money data changes. The
-- client polls it (on focus and every minute while visible) and refreshes only when it moves.
--   * accounts.updated_at moves on every balance change (trg_accounts_set_updated_at), so any
--     movement created, edited or DELETED bumps it;
--   * transactions.updated_at covers edits that do not move a balance (description, category).

CREATE INDEX IF NOT EXISTS idx_transactions_user_updated ON public.transactions (user_id, updated_at DESC);

CREATE FUNCTION public.my_data_version()
RETURNS timestamptz
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT greatest(
    (SELECT max(a.updated_at) FROM public.accounts a WHERE a.user_id = auth.uid()),
    (SELECT max(t.updated_at) FROM public.transactions t WHERE t.user_id = auth.uid())
  )
$$;

REVOKE ALL ON FUNCTION public.my_data_version() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_data_version() TO authenticated;
