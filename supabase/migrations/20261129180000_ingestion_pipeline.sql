-- I2: durable pipeline for bank email ingestion (docs/arquitectura/06 §3).
--
--   receive (Edge Function, service role)  -> ingestion_receive(): inbox row + queue message
--   process (Edge Function, service role)  -> ingestion_read_batch() -> parse (ingestion-core)
--                                          -> ingest_bank_transaction(): record or send to review
--   user (app)                             -> confirm_inbound_email() / dismiss_inbound_email()
--
-- Money still goes ONLY through save_transaction(): ingestion calls it on behalf of the email's
-- owner (request.jwt.claims), so balances, DGII tax, ownership and category rules are exactly the
-- ones a signed-in user gets. save_transaction itself is not modified.

CREATE EXTENSION IF NOT EXISTS pgmq;
SELECT pgmq.create('inbound_emails');

-- Raw emails (.eml), immutable and private: no policies, only the service role reads or writes.
INSERT INTO storage.buckets (id, name, public) VALUES ('inbound-emails', 'inbound-emails', false)
ON CONFLICT (id) DO NOTHING;

-- ---------------------------------------------------------------------------------------------
-- Per-user forwarding address: <alias>@<ingestion domain>. Random, so it reveals nothing about
-- the person, and it is how an incoming email is attributed to its owner.
CREATE TABLE public.ingestion_addresses (
  user_id    uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
  alias      text NOT NULL UNIQUE CHECK (alias ~ '^[a-z0-9]{12}$'),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.ingestion_addresses ENABLE ROW LEVEL SECURITY;
CREATE POLICY ingestion_addresses_select_own ON public.ingestion_addresses
  FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));
REVOKE INSERT, UPDATE, DELETE ON public.ingestion_addresses FROM anon, authenticated;

-- Inbox: one row per received email, kept whatever happens to it ("never discarded silently").
CREATE TABLE public.inbound_emails (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  -- Message-ID, or "sha256:<hash of the raw email>" when it has none: the idempotency key.
  dedupe_key     text NOT NULL,
  from_address   text,
  subject        text NOT NULL DEFAULT '',
  sent_at        timestamptz,
  received_at    timestamptz NOT NULL DEFAULT now(),
  storage_path   text NOT NULL,
  status         text NOT NULL DEFAULT 'queued' CHECK (status IN
                   ('queued', 'recorded', 'needs_review', 'unknown_template', 'ignored', 'failed', 'dismissed')),
  attempts       integer NOT NULL DEFAULT 0,
  parser_version text,
  bank_id        text,
  template_id    text,
  confidence     numeric(4, 3),
  reason         text,
  last_error     text,
  event          jsonb,
  trace          jsonb,
  transaction_id uuid REFERENCES public.transactions (id) ON DELETE SET NULL,
  processed_at   timestamptz,
  UNIQUE (user_id, dedupe_key)
);
CREATE INDEX inbound_emails_user_pending ON public.inbound_emails (user_id, received_at DESC)
  WHERE status IN ('needs_review', 'unknown_template', 'failed');
CREATE INDEX inbound_emails_transaction ON public.inbound_emails (transaction_id) WHERE transaction_id IS NOT NULL;
ALTER TABLE public.inbound_emails ENABLE ROW LEVEL SECURITY;
CREATE POLICY inbound_emails_select_own ON public.inbound_emails
  FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));
-- Status changes only through the functions below; the storage path is not the user's business.
-- (A column REVOKE has no effect over a table-level grant, so the readable columns are listed.)
REVOKE ALL ON public.inbound_emails FROM anon, authenticated;
GRANT SELECT (id, user_id, dedupe_key, from_address, subject, sent_at, received_at, status, attempts,
              parser_version, bank_id, template_id, confidence, reason, last_error, event, trace,
              transaction_id, processed_at)
  ON public.inbound_emails TO authenticated;

-- ---------------------------------------------------------------------------------------------
-- The signed-in user's forwarding alias, created on first use.
CREATE FUNCTION public.my_ingestion_address()
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_alias text;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = 'insufficient_privilege';
  END IF;
  LOOP
    SELECT a.alias INTO v_alias FROM public.ingestion_addresses a WHERE a.user_id = v_user;
    IF FOUND THEN RETURN v_alias; END IF;
    BEGIN
      INSERT INTO public.ingestion_addresses (user_id, alias)
      VALUES (v_user, substr(replace(gen_random_uuid()::text, '-', ''), 1, 12))
      ON CONFLICT (user_id) DO NOTHING;
    EXCEPTION WHEN unique_violation THEN
      NULL; -- alias collision: loop and draw another
    END;
  END LOOP;
END $$;

-- Called by the receiving Edge Function after storing the raw email. Unknown alias -> no row
-- (the worker rejects the email). A repeated delivery returns the existing row, not re-queued.
CREATE FUNCTION public.ingestion_receive(
  p_alias text, p_dedupe_key text, p_from text, p_subject text, p_sent_at timestamptz, p_storage_path text)
RETURNS TABLE (email_id uuid, is_new boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid;
  v_id uuid;
BEGIN
  IF coalesce(p_dedupe_key, '') = '' OR coalesce(p_storage_path, '') = '' THEN
    RAISE EXCEPTION 'dedupe_key and storage_path are required' USING ERRCODE = 'check_violation';
  END IF;
  SELECT a.user_id INTO v_user FROM public.ingestion_addresses a WHERE a.alias = lower(trim(p_alias));
  IF NOT FOUND THEN RETURN; END IF;

  INSERT INTO public.inbound_emails (user_id, dedupe_key, from_address, subject, sent_at, storage_path)
  VALUES (v_user, p_dedupe_key, lower(p_from), coalesce(p_subject, ''), p_sent_at, p_storage_path)
  ON CONFLICT (user_id, dedupe_key) DO NOTHING
  RETURNING id INTO v_id;

  IF v_id IS NULL THEN
    SELECT e.id INTO v_id FROM public.inbound_emails e WHERE e.user_id = v_user AND e.dedupe_key = p_dedupe_key;
    email_id := v_id; is_new := false; RETURN NEXT; RETURN;
  END IF;

  PERFORM pgmq.send('inbound_emails', jsonb_build_object('email_id', v_id));
  email_id := v_id; is_new := true; RETURN NEXT;
END $$;

-- Next batch to process. A message stays invisible for p_vt seconds; if it is not acknowledged
-- (crash, timeout) it comes back. After p_max_attempts the email is marked failed (dead letter).
CREATE FUNCTION public.ingestion_read_batch(p_qty integer DEFAULT 10, p_vt integer DEFAULT 120, p_max_attempts integer DEFAULT 5)
RETURNS TABLE (msg_id bigint, email_id uuid, storage_path text, attempt integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  r record;
  v_email uuid;
  v_path text;
  v_status text;
BEGIN
  FOR r IN SELECT * FROM pgmq.read('inbound_emails', p_vt, p_qty) LOOP
    v_email := nullif(r.message->>'email_id', '')::uuid;
    UPDATE public.inbound_emails e SET attempts = r.read_ct
    WHERE e.id = v_email
    RETURNING e.storage_path, e.status INTO v_path, v_status;

    IF NOT FOUND OR v_status <> 'queued' THEN
      PERFORM pgmq.delete('inbound_emails', r.msg_id); -- stale message: already processed
      CONTINUE;
    END IF;
    IF r.read_ct > p_max_attempts THEN
      UPDATE public.inbound_emails e
      SET status = 'failed', reason = 'too many attempts', processed_at = now()
      WHERE e.id = v_email;
      PERFORM pgmq.delete('inbound_emails', r.msg_id);
      CONTINUE;
    END IF;

    msg_id := r.msg_id; email_id := v_email; storage_path := v_path; attempt := r.read_ct;
    RETURN NEXT;
  END LOOP;
END $$;

-- A transient processing error (storage down, crash in the parser): remembered for diagnosis;
-- the message is not acknowledged, so it is retried.
CREATE FUNCTION public.ingestion_report_error(p_email_id uuid, p_error text)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  UPDATE public.inbound_emails SET last_error = left(p_error, 1000) WHERE id = p_email_id AND status = 'queued';
$$;

-- ---------------------------------------------------------------------------------------------
-- The user's active account with these last 4 digits AND this currency. Exactly one or nothing:
-- a DOP debit card used abroad reports US$ but debits pesos, so a currency mismatch must go to
-- review instead of being recorded with the wrong amount. Dual-currency cards share the last 4
-- and are told apart by the currency.
CREATE FUNCTION public.ingest_find_account(p_user uuid, p_last4 text, p_currency text)
RETURNS uuid
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT CASE WHEN count(*) = 1 THEN min(a.id::text)::uuid END
  FROM public.accounts a
  WHERE a.user_id = p_user AND a.is_active AND p_last4 ~ '^\d{4}$'
    AND a.last_4_digits = p_last4 AND a.currency::text = p_currency
$$;

-- BankEvent -> save_transaction, as the email's owner. Raises (with a message for the review
-- queue) whenever the event cannot be recorded unambiguously.
CREATE FUNCTION public.ingest_record_event(p_user uuid, p_event jsonb)
RETURNS uuid
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_kind text := p_event->>'eventType';
  v_amount numeric := (p_event->>'amount')::numeric;
  v_currency text := p_event->>'currency';
  v_date date := (p_event->>'occurredOn')::date;
  v_last4 text := p_event->>'accountLast4';
  v_other_last4 text := p_event->>'counterpartyLast4';
  v_account uuid;
  v_other uuid;
  v_label text;
  v_tx jsonb;
  v_id uuid;
BEGIN
  IF v_amount IS NULL OR v_amount <= 0 OR v_currency IS NULL OR v_date IS NULL THEN
    RAISE EXCEPTION 'Evento incompleto' USING ERRCODE = 'check_violation';
  END IF;
  v_account := public.ingest_find_account(p_user, v_last4, v_currency);
  IF v_account IS NULL THEN
    RAISE EXCEPTION 'No encontramos una cuenta % terminada en %', v_currency, coalesce(v_last4, '(sin número)')
      USING ERRCODE = 'no_data_found';
  END IF;

  v_label := coalesce(nullif(p_event->>'merchant', ''), nullif(p_event->>'counterpartyName', ''));
  CASE v_kind
    WHEN 'purchase' THEN
      v_tx := jsonb_build_object('type', 'expense', 'account_id', v_account, 'payment_method', 'card',
                                 'description', coalesce(v_label, 'Compra'));
    WHEN 'fee' THEN
      v_tx := jsonb_build_object('type', 'expense', 'account_id', v_account, 'payment_method', 'direct_debit',
                                 'description', coalesce(v_label, 'Cargo bancario'));
    WHEN 'transfer_in' THEN
      v_tx := jsonb_build_object('type', 'income', 'account_id', v_account, 'payment_method', 'transfer',
                                 'description', coalesce(v_label, 'Transferencia recibida'));
    WHEN 'reversal' THEN
      v_tx := jsonb_build_object('type', 'income', 'account_id', v_account, 'payment_method', 'card',
                                 'description', coalesce(v_label, 'Reverso'));
    WHEN 'transfer_out' THEN
      -- To one of the user's own accounts when the counterparty is recognised, otherwise to a
      -- third party (save_transaction applies the DGII tax).
      v_other := CASE WHEN v_other_last4 IS NOT NULL THEN public.ingest_find_account(p_user, v_other_last4, v_currency) END;
      v_tx := jsonb_build_object('type', 'transfer', 'account_id', v_account, 'transfer_to_account_id', v_other,
                                 'payment_method', 'transfer', 'description', coalesce(v_label, 'Transferencia enviada'));
    WHEN 'card_payment' THEN
      v_other := public.ingest_find_account(p_user, v_other_last4, v_currency);
      IF v_other IS NULL THEN
        RAISE EXCEPTION 'No encontramos la otra cuenta del pago (terminada en %)', coalesce(v_other_last4, '(sin número)')
          USING ERRCODE = 'no_data_found';
      END IF;
      -- The email may come from the card (payment received) or from the bank account (payment sent).
      IF (SELECT a.type FROM public.accounts a WHERE a.id = v_account) = 'credit_card' THEN
        v_tx := jsonb_build_object('account_id', v_other, 'transfer_to_account_id', v_account);
      ELSE
        v_tx := jsonb_build_object('account_id', v_account, 'transfer_to_account_id', v_other);
      END IF;
      IF (SELECT a.type FROM public.accounts a WHERE a.id = (v_tx->>'transfer_to_account_id')::uuid) <> 'credit_card' THEN
        RAISE EXCEPTION 'El pago de tarjeta no tiene una tarjeta de destino' USING ERRCODE = 'check_violation';
      END IF;
      v_tx := v_tx || jsonb_build_object('type', 'transfer', 'payment_method', 'transfer', 'description', 'Pago de tarjeta');
    ELSE
      RAISE EXCEPTION 'Este tipo de aviso no se registra solo (%)', coalesce(v_kind, 'sin tipo') USING ERRCODE = 'check_violation';
  END CASE;

  v_tx := v_tx || jsonb_build_object('amount', v_amount, 'date', v_date);

  -- Act as the owner. Transaction-local, and rolled back with the caller's subtransaction on error.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', p_user::text, true);
  v_id := public.save_transaction(v_tx);
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  RETURN v_id;
END $$;

-- Stores the parser's verdict and, when it is confident, records the movement. Idempotent: an
-- email that is no longer queued is left as it is (duplicate or late delivery of the message).
-- p_result is ingestion-core's ParseResult. p_msg_id, when given, is acknowledged in the same
-- transaction, so "recorded" and "removed from the queue" cannot diverge.
CREATE FUNCTION public.ingest_bank_transaction(p_email_id uuid, p_result jsonb, p_msg_id bigint DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_email public.inbound_emails%ROWTYPE;
  v_status text := p_result->>'status';
  v_final text;
  v_reason text := p_result->>'reason';
  v_tx uuid;
BEGIN
  SELECT * INTO v_email FROM public.inbound_emails e WHERE e.id = p_email_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'inbound email % not found', p_email_id USING ERRCODE = 'no_data_found';
  END IF;

  IF v_email.status = 'queued' THEN
    IF v_status IS NULL OR v_status NOT IN ('parsed', 'needs_review', 'ignored', 'unknown_template') THEN
      RAISE EXCEPTION 'invalid parse status %', v_status USING ERRCODE = 'check_violation';
    END IF;

    v_final := v_status;
    IF v_status = 'parsed' THEN
      BEGIN
        v_tx := public.ingest_record_event(v_email.user_id, p_result->'event');
        v_final := 'recorded';
      EXCEPTION WHEN OTHERS THEN
        -- Never lost, never guessed: the user sees why and decides.
        v_final := 'needs_review';
        v_reason := SQLERRM;
      END;
    END IF;

    UPDATE public.inbound_emails SET
      status = v_final,
      transaction_id = v_tx,
      parser_version = p_result->>'parserVersion',
      bank_id = p_result->>'bankId',
      template_id = p_result->>'templateId',
      confidence = nullif(p_result->>'confidence', '')::numeric,
      reason = v_reason,
      last_error = NULL,
      event = p_result->'event',
      trace = p_result->'trace',
      processed_at = now()
    WHERE id = p_email_id;
  ELSE
    v_final := v_email.status;
  END IF;

  IF p_msg_id IS NOT NULL THEN
    PERFORM pgmq.delete('inbound_emails', p_msg_id);
  END IF;
  RETURN v_final;
END $$;

-- Reprocess emails after an adapter improves (doc 06 §3): back to the queue, idempotently.
CREATE FUNCTION public.requeue_inbound_emails(
  p_statuses text[] DEFAULT ARRAY['needs_review', 'unknown_template', 'failed'], p_bank_id text DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_count integer := 0;
  v_id uuid;
BEGIN
  IF p_statuses && ARRAY['recorded', 'dismissed'] THEN
    RAISE EXCEPTION 'recorded or dismissed emails are never reprocessed' USING ERRCODE = 'check_violation';
  END IF;
  FOR v_id IN
    UPDATE public.inbound_emails e SET status = 'queued', attempts = 0, last_error = NULL
    WHERE e.status = ANY (p_statuses) AND (p_bank_id IS NULL OR e.bank_id = p_bank_id)
    RETURNING e.id
  LOOP
    PERFORM pgmq.send('inbound_emails', jsonb_build_object('email_id', v_id));
    v_count := v_count + 1;
  END LOOP;
  RETURN v_count;
END $$;

-- ---------------------------------------------------------------------------------------------
-- Review queue (the user). Marks an email the user resolved; owner and state are checked here.
CREATE FUNCTION public.resolve_inbound_email(p_email_id uuid, p_status text, p_transaction_id uuid DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := auth.uid();
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_status NOT IN ('recorded', 'dismissed') OR (p_status = 'recorded') <> (p_transaction_id IS NOT NULL) THEN
    RAISE EXCEPTION 'invalid resolution' USING ERRCODE = 'check_violation';
  END IF;
  IF p_transaction_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.transactions t WHERE t.id = p_transaction_id AND t.user_id = v_user) THEN
    RAISE EXCEPTION 'Movimiento no encontrado' USING ERRCODE = 'no_data_found';
  END IF;

  -- The row lock serialises two confirmations of the same email; the second one fails here and
  -- rolls back the movement it created.
  UPDATE public.inbound_emails SET status = p_status, transaction_id = p_transaction_id, processed_at = now()
  WHERE id = p_email_id AND user_id = v_user AND status IN ('needs_review', 'unknown_template', 'failed');
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Este correo ya fue resuelto o no existe' USING ERRCODE = 'no_data_found';
  END IF;
END $$;

-- Confirm (or correct) a movement from the review queue: recorded with the user's own rights.
CREATE FUNCTION public.confirm_inbound_email(p_email_id uuid, p_tx jsonb)
RETURNS uuid
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_id uuid;
BEGIN
  v_id := public.save_transaction(p_tx - 'id'); -- always a new movement
  PERFORM public.resolve_inbound_email(p_email_id, 'recorded', v_id);
  RETURN v_id;
END $$;

CREATE FUNCTION public.dismiss_inbound_email(p_email_id uuid)
RETURNS void
LANGUAGE sql
SET search_path = ''
AS $$
  SELECT public.resolve_inbound_email(p_email_id, 'dismissed', NULL);
$$;

-- ---------------------------------------------------------------------------------------------
-- Pipeline functions: service role only (Edge Functions). Review functions: signed-in users.
REVOKE ALL ON FUNCTION
  public.ingestion_receive(text, text, text, text, timestamptz, text),
  public.ingestion_read_batch(integer, integer, integer),
  public.ingestion_report_error(uuid, text),
  public.ingest_find_account(uuid, text, text),
  public.ingest_record_event(uuid, jsonb),
  public.ingest_bank_transaction(uuid, jsonb, bigint),
  public.requeue_inbound_emails(text[], text)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION
  public.ingestion_receive(text, text, text, text, timestamptz, text),
  public.ingestion_read_batch(integer, integer, integer),
  public.ingestion_report_error(uuid, text),
  public.ingest_bank_transaction(uuid, jsonb, bigint),
  public.requeue_inbound_emails(text[], text)
TO service_role;

REVOKE ALL ON FUNCTION
  public.my_ingestion_address(),
  public.resolve_inbound_email(uuid, text, uuid),
  public.confirm_inbound_email(uuid, jsonb),
  public.dismiss_inbound_email(uuid)
FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION
  public.my_ingestion_address(),
  public.resolve_inbound_email(uuid, text, uuid),
  public.confirm_inbound_email(uuid, jsonb),
  public.dismiss_inbound_email(uuid)
TO authenticated;
