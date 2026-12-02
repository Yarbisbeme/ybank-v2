-- "Ver correo" in the inbox (owner's request, 2026-12-01): a bank notice sometimes says more than
-- the movement it carries, and the person wants to read it. process-emails sends the email's
-- visible text (bodyText, plain text from ingestion-core, never HTML) and ingest_bank_transaction
-- keeps it in inbound_emails.body_text. Users cannot read inbound_emails: inbound_email_body()
-- returns it to the email's owner only. Security notices keep no text (doc 06: never a password).
-- Emails processed before this change have no text.

ALTER TABLE public.inbound_emails ADD COLUMN body_text text;
COMMENT ON COLUMN public.inbound_emails.body_text IS 'Visible text of the email (plain, capped at 20,000 chars); NULL for security notices and older emails.';

CREATE FUNCTION public.inbound_email_body(p_email_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_email public.inbound_emails;
BEGIN
  IF v_user IS NULL THEN
    PERFORM public.app_error('ybank.not_authenticated', 'Inicia sesión para continuar', '{}'::jsonb, 'insufficient_privilege');
  END IF;
  SELECT * INTO v_email FROM public.inbound_emails e WHERE e.id = p_email_id AND e.user_id = v_user;
  IF NOT FOUND THEN
    PERFORM public.app_error('ybank.inbound_email_not_found', 'Correo no encontrado', jsonb_build_object('emailId', p_email_id), 'no_data_found');
  END IF;
  RETURN jsonb_build_object(
    'from', v_email.from_address,
    'subject', v_email.subject,
    'receivedAt', v_email.received_at,
    'text', CASE WHEN v_email.reason_code = 'security_notice' THEN NULL ELSE v_email.body_text END);
END $$;

REVOKE ALL ON FUNCTION public.inbound_email_body(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inbound_email_body(uuid) TO authenticated;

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
      -- What the email says, for the inbox's "Ver correo". Never for a security notice (it can carry a
      -- password); capped, plain text only (no HTML: no trackers, no links to follow).
      body_text = CASE WHEN p_result->>'reason' = 'security_notice' THEN NULL
                       ELSE left(nullif(p_result->>'bodyText', ''), 20000) END,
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
