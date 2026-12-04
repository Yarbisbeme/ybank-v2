-- Owner's decision (2026-12-04): do not retain raw .eml files or body_text indefinitely in
-- Supabase Free Storage/DB. Keep them only while an email is pending in the user's inbox
-- ('needs_review', 'unknown_template', 'failed'). Once recorded, ignored, or resolved by the user,
-- clear body_text immediately and let process-emails delete the .eml from Storage and NULL out
-- storage_path.

ALTER TABLE public.inbound_emails ALTER COLUMN storage_path DROP NOT NULL;

CREATE OR REPLACE FUNCTION public.ingest_bank_transaction(p_email_id uuid, p_result jsonb, p_msg_id bigint DEFAULT NULL::bigint)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_email public.inbound_emails%ROWTYPE;
  v_status text := p_result->>'status';
  v_final text;
  v_reason text := p_result->>'reason';
  v_tx uuid;
  v_user uuid;
  v_code text;
  v_params jsonb;
  v_detail text;
BEGIN
  SELECT e.user_id INTO v_user FROM public.inbound_emails e WHERE e.id = p_email_id;
  IF NOT FOUND THEN
    PERFORM public.app_error('ybank.inbound_email_not_found', 'Correo no encontrado', jsonb_build_object('emailId', p_email_id), 'no_data_found');
  END IF;
  -- Both sides of one transfer must not be recorded concurrently.
  PERFORM pg_advisory_xact_lock(hashtext('ybank.ingest'), hashtext(v_user::text));

  SELECT * INTO v_email FROM public.inbound_emails e WHERE e.id = p_email_id FOR UPDATE;

  IF v_email.status = 'queued' THEN
    IF v_status IS NULL OR v_status NOT IN ('parsed', 'needs_review', 'ignored', 'unknown_template') THEN
      PERFORM public.app_error('ybank.invalid_parse_status', 'Resultado del lector no válido', jsonb_build_object('status', v_status), 'check_violation');
    END IF;

    v_final := v_status;
    IF v_status = 'parsed' THEN
      BEGIN
        PERFORM set_config('ybank.ingest_paired', 'off', true);
        -- Rolled back with the movement if recording fails (subtransaction).
        PERFORM set_config('ybank.origin', 'email_auto', true);
        v_tx := public.ingest_record_event(v_email.user_id, p_result->'event');
        PERFORM set_config('ybank.origin', '', true);
        v_final := 'recorded';
        -- Set by ingest_record_event when it reused an existing movement (rolled back with it on error).
        IF current_setting('ybank.ingest_paired', true) = 'on' THEN
          v_reason := 'paired_with_existing_movement';
        END IF;
      EXCEPTION WHEN OTHERS THEN
        -- Never lost, never guessed: the user sees why and decides. A keyed error gives the
        -- screen a code + parameters to translate, and keeps its Spanish text as the reason.
        GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
        v_final := 'needs_review';
        v_reason := SQLERRM;
        -- app_error's DETAIL is jsonb text, so its keys come out sorted: {"code": ..., "params": ...}.
        -- Checked before casting so a foreign, non-JSON detail cannot break this handler.
        IF v_detail LIKE '{"code": "ybank.%' THEN
          v_code := substr((v_detail::jsonb)->>'code', 7);
          v_params := (v_detail::jsonb)->'params';
        ELSE
          v_code := 'unexpected_error';
        END IF;
      END;
    END IF;

    -- Reasons that come from the parser get a code too (doc 06 §3.3).
    v_code := coalesce(v_code, public.ingest_reason_code(v_reason));
    v_params := coalesce(v_params, public.ingest_reason_params(v_reason));

    UPDATE public.inbound_emails SET
      status = v_final,
      transaction_id = v_tx,
      parser_version = p_result->>'parserVersion',
      bank_id = p_result->>'bankId',
      template_id = p_result->>'templateId',
      confidence = nullif(p_result->>'confidence', '')::numeric,
      reason = v_reason,
      reason_code = v_code,
      reason_params = v_params,
      last_error = NULL,
      event = p_result->'event',
      trace = p_result->'trace',
      -- Plain text only for emails waiting in the user's inbox (never security notices, and
      -- dropped once recorded or ignored so DB space stays lean).
      body_text = CASE
        WHEN v_final IN ('needs_review', 'unknown_template', 'failed')
         AND p_result->>'reason' IS DISTINCT FROM 'security_notice'
        THEN left(nullif(p_result->>'bodyText', ''), 20000)
        ELSE NULL END,
      -- Only Google's own confirmation links (a forged email cannot plant a phishing link).
      confirmation_url = CASE
        WHEN v_final = 'ignored' AND p_result->>'actionUrl' ~ '^https://(mail-settings|mail)\.google\.com/mail/'
        THEN p_result->>'actionUrl' END,
      processed_at = now()
    WHERE id = p_email_id;
  ELSE
    v_final := v_email.status;
  END IF;

  IF p_msg_id IS NOT NULL THEN
    PERFORM pgmq.delete('inbound_emails', p_msg_id);
  END IF;
  RETURN v_final;
END $function$;

CREATE OR REPLACE FUNCTION public.resolve_inbound_email(p_email_id uuid, p_status text, p_transaction_id uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_user uuid := auth.uid();
  v_event jsonb;
  v_account uuid;
  v_account_currency text;
  v_dest uuid;
  v_dest_currency text;
BEGIN
  IF v_user IS NULL THEN
    PERFORM public.app_error('ybank.not_authenticated', 'Inicia sesión para continuar', '{}'::jsonb, 'insufficient_privilege');
  END IF;
  IF p_status NOT IN ('recorded', 'dismissed') OR (p_status = 'recorded') <> (p_transaction_id IS NOT NULL) THEN
    PERFORM public.app_error('ybank.invalid_resolution', 'Resolución no válida', '{}'::jsonb, 'check_violation');
  END IF;
  IF p_transaction_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.transactions t WHERE t.id = p_transaction_id AND t.user_id = v_user) THEN
    PERFORM public.app_error('ybank.transaction_not_found', 'Movimiento no encontrado', '{}'::jsonb, 'no_data_found');
  END IF;

  -- The row lock serialises two confirmations of the same email; the second one fails here and
  -- rolls back the movement it created.
  -- Resolved: clear review fields and body_text; the next cron sweep removes the .eml in Storage.
  UPDATE public.inbound_emails SET status = p_status, transaction_id = p_transaction_id, processed_at = now(),
    reason = NULL, reason_code = NULL, reason_params = NULL, body_text = NULL
  WHERE id = p_email_id AND user_id = v_user AND status IN ('needs_review', 'unknown_template', 'failed')
  RETURNING event INTO v_event;
  IF NOT FOUND THEN
    PERFORM public.app_error('ybank.email_already_resolved', 'Este correo ya fue resuelto o no existe', '{}'::jsonb, 'no_data_found');
  END IF;

  -- Learn the digits the email used for the account the user chose. Card payments involve two
  -- accounts and teach nothing; a currency mismatch teaches nothing either.
  IF p_status = 'recorded'
     AND v_event->>'eventType' IN ('purchase', 'fee', 'bill_payment', 'cash_withdrawal', 'transfer_out', 'transfer_in', 'reversal')
     AND v_event->>'accountLast4' ~ '^\d{4}$' THEN
    -- The account the email speaks of: where the money arrived for a received transfer recorded as
    -- a transfer (its destination), the movement's own account otherwise.
    SELECT a.id, a.currency::text INTO v_account, v_account_currency
    FROM public.transactions t
    JOIN public.accounts a ON a.id = CASE WHEN v_event->>'eventType' = 'transfer_in' AND t.type IN ('transfer', 'payment')
                                          THEN t.transfer_to_account_id ELSE t.account_id END
    WHERE t.id = p_transaction_id;
    IF v_account_currency = v_event->>'currency' THEN
      PERFORM public.ingest_learn_digits(v_user, v_account, v_event->>'accountLast4', 'learned');
    END IF;
  END IF;

  -- A transfer confirmed to one of the user's accounts teaches its beneficiary nickname and the
  -- destination digits (doc 06 §5.6). Only new emails use them: other pending emails stay for the
  -- user to confirm one by one (owner's decision, 2026-12-01).
  IF p_status = 'recorded' AND v_event->>'eventType' = 'transfer_out'
     AND public.normalize_nickname(v_event->>'counterpartyName') IS NOT NULL THEN
    SELECT t.transfer_to_account_id, a.currency::text INTO v_dest, v_dest_currency
    FROM public.transactions t JOIN public.accounts a ON a.id = t.transfer_to_account_id
    WHERE t.id = p_transaction_id;
    IF v_dest IS NOT NULL AND v_dest_currency = v_event->>'currency' THEN
      INSERT INTO public.beneficiary_aliases (user_id, nickname_key, account_id)
      VALUES (v_user, public.normalize_nickname(v_event->>'counterpartyName'), v_dest)
      ON CONFLICT (user_id, nickname_key) DO UPDATE SET account_id = EXCLUDED.account_id;
      IF v_event->>'counterpartyLast4' ~ '^[0-9]{4}$' THEN
        PERFORM public.ingest_learn_digits(v_user, v_dest, v_event->>'counterpartyLast4', 'learned');
      END IF;
    END IF;
  END IF;
END $function$;

CREATE OR REPLACE FUNCTION public.requeue_inbound_emails(p_statuses text[] DEFAULT ARRAY['needs_review'::text, 'unknown_template'::text, 'failed'::text], p_bank_id text DEFAULT NULL::text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_count integer := 0;
  v_id uuid;
BEGIN
  IF p_statuses && ARRAY['recorded', 'dismissed'] THEN
    PERFORM public.app_error('ybank.requeue_not_allowed', 'Los correos registrados o descartados no se reprocesan', '{}'::jsonb, 'check_violation');
  END IF;
  FOR v_id IN
    UPDATE public.inbound_emails e SET status = 'queued', attempts = 0, last_error = NULL
    WHERE e.status = ANY (p_statuses)
      AND (p_bank_id IS NULL OR e.bank_id = p_bank_id)
      AND e.storage_path IS NOT NULL
    RETURNING e.id
  LOOP
    PERFORM pgmq.send('inbound_emails', jsonb_build_object('email_id', v_id));
    v_count := v_count + 1;
  END LOOP;
  RETURN v_count;
END $function$;

CREATE OR REPLACE FUNCTION public.ingestion_list_stale_raw(p_qty integer DEFAULT 50)
 RETURNS TABLE(email_id uuid, storage_path text)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT e.id AS email_id, e.storage_path
  FROM public.inbound_emails e
  WHERE e.status IN ('recorded', 'dismissed', 'ignored')
    AND e.storage_path IS NOT NULL
  ORDER BY e.processed_at NULLS LAST, e.received_at
  LIMIT greatest(1, least(coalesce(p_qty, 50), 200))
$function$;

REVOKE ALL ON FUNCTION public.ingestion_list_stale_raw(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ingestion_list_stale_raw(integer) TO service_role;

CREATE OR REPLACE FUNCTION public.ingestion_mark_raw_deleted(p_ids uuid[])
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_count integer;
BEGIN
  UPDATE public.inbound_emails e
  SET storage_path = NULL
  WHERE e.id = ANY(coalesce(p_ids, ARRAY[]::uuid[]))
    AND e.status IN ('recorded', 'dismissed', 'ignored')
    AND e.storage_path IS NOT NULL;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END $function$;

REVOKE ALL ON FUNCTION public.ingestion_mark_raw_deleted(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ingestion_mark_raw_deleted(uuid[]) TO service_role;

CREATE OR REPLACE FUNCTION public.ingestion_tick()
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_url text;
  v_secret text;
  v_has_queue boolean;
  v_has_stale_raw boolean;
BEGIN
  -- Only visible messages count: one being processed (inside its visibility timeout) is not work.
  SELECT EXISTS (SELECT 1 FROM pgmq.q_inbound_emails q WHERE q.vt <= clock_timestamp()) INTO v_has_queue;
  SELECT EXISTS (
    SELECT 1 FROM public.inbound_emails e
    WHERE e.status IN ('recorded', 'dismissed', 'ignored') AND e.storage_path IS NOT NULL
  ) INTO v_has_stale_raw;

  IF NOT v_has_queue AND NOT v_has_stale_raw THEN
    RETURN NULL;
  END IF;
  SELECT s.decrypted_secret INTO v_url FROM vault.decrypted_secrets s WHERE s.name = 'ingest_process_url';
  SELECT s.decrypted_secret INTO v_secret FROM vault.decrypted_secrets s WHERE s.name = 'ingest_cron_secret';
  IF v_url IS NULL OR v_secret IS NULL THEN
    RETURN NULL;
  END IF;
  RETURN net.http_post(
    url := v_url,
    body := '{}'::jsonb,
    headers := jsonb_build_object('Authorization', 'Bearer ' || v_secret, 'Content-Type', 'application/json'),
    timeout_milliseconds := 60000
  );
END $function$;
