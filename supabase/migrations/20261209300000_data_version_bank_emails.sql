-- my_data_version() also moves when a bank email arrives or is processed (prod, 2026-12-09: a new
-- person's Gmail forwarding confirmation arrived with its link, but Ajustes → Correos del banco
-- kept showing "waiting" and no "Confirmar en Gmail" button).
--
-- The screens cache inbound_emails (forwarding status, the inbox and its badge) for an hour, also
-- across reloads (IndexedDB), and nothing told them a new email had arrived: my_data_version()
-- only looked at accounts and movements, and an email that records nothing (Gmail's confirmation,
-- a notice waiting for review) moves neither. Now it also takes the user's newest email arrival
-- and processing time, and the client refreshes its ingestion queries when it moves.

-- max() per user without visiting the user's emails one by one.
CREATE INDEX IF NOT EXISTS inbound_emails_user_received ON public.inbound_emails (user_id, received_at DESC);
CREATE INDEX IF NOT EXISTS inbound_emails_user_processed ON public.inbound_emails (user_id, processed_at DESC) WHERE processed_at IS NOT NULL;

CREATE OR REPLACE FUNCTION public.my_data_version()
RETURNS timestamptz
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT greatest(
    (SELECT max(a.updated_at) FROM public.accounts a WHERE a.user_id = auth.uid()),
    (SELECT max(t.updated_at) FROM public.transactions t WHERE t.user_id = auth.uid()),
    (SELECT max(e.received_at) FROM public.inbound_emails e WHERE e.user_id = auth.uid()),
    (SELECT max(e.processed_at) FROM public.inbound_emails e WHERE e.user_id = auth.uid() AND e.processed_at IS NOT NULL)
  )
$$;
