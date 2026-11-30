-- I4c: an account can be known by more than one set of last four digits (doc 06 §5.3).
-- A debit card purchase email shows the CARD's digits (APAP: "Tarjeta de Débito terminada en
-- 1234"), not the account's, so the event cannot be matched and goes to review. When the user
-- confirms it on an account, the app learns "1234 = this account" and reprocesses the other
-- pending emails with those digits. The user can also add or remove digits by hand.
--
-- Safety: an alias is only kept when, in that currency, no other active account of the user
-- already answers to those digits (as its own number or as an alias): a match must stay unique.

CREATE TABLE public.account_digit_aliases (
  account_id uuid NOT NULL REFERENCES public.accounts (id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  last4      text NOT NULL CHECK (last4 ~ '^\d{4}$'),
  source     text NOT NULL CHECK (source IN ('learned', 'manual')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, last4)
);
CREATE INDEX account_digit_aliases_user_last4 ON public.account_digit_aliases (user_id, last4);
ALTER TABLE public.account_digit_aliases ENABLE ROW LEVEL SECURITY;
CREATE POLICY account_digit_aliases_select_own ON public.account_digit_aliases
  FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));
CREATE POLICY account_digit_aliases_delete_own ON public.account_digit_aliases
  FOR DELETE TO authenticated USING (user_id = (SELECT auth.uid()));
REVOKE INSERT, UPDATE ON public.account_digit_aliases FROM anon, authenticated;

-- Matching now also uses the aliases (still exactly one active account in that currency).
CREATE OR REPLACE FUNCTION public.ingest_find_account(p_user uuid, p_last4 text, p_currency text)
RETURNS uuid
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT CASE WHEN count(*) = 1 THEN min(a.id::text)::uuid END
  FROM public.accounts a
  WHERE a.user_id = p_user AND a.is_active AND p_last4 ~ '^\d{4}$' AND a.currency::text = p_currency
    AND (a.last_4_digits = p_last4
         OR EXISTS (SELECT 1 FROM public.account_digit_aliases d WHERE d.account_id = a.id AND d.last4 = p_last4))
$$;

-- Remembers the digits for the account (when unambiguous) and puts the user's pending emails
-- with those digits back in the queue. Returns how many emails were requeued; 0 when the digits
-- could not be learned.
CREATE FUNCTION public.ingest_learn_digits(p_user uuid, p_account uuid, p_last4 text, p_source text)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_currency text;
  v_count integer := 0;
  v_id uuid;
BEGIN
  SELECT a.currency::text INTO v_currency
  FROM public.accounts a
  WHERE a.id = p_account AND a.user_id = p_user AND a.is_active;
  IF NOT FOUND OR p_last4 IS NULL OR p_last4 !~ '^\d{4}$' THEN
    RETURN 0;
  END IF;
  -- Another account of the same currency already answers to these digits: learning would make
  -- every future match ambiguous.
  IF EXISTS (
    SELECT 1 FROM public.accounts a
    WHERE a.user_id = p_user AND a.is_active AND a.id <> p_account AND a.currency::text = v_currency
      AND (a.last_4_digits = p_last4
           OR EXISTS (SELECT 1 FROM public.account_digit_aliases d WHERE d.account_id = a.id AND d.last4 = p_last4))) THEN
    RETURN 0;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.accounts a WHERE a.id = p_account AND a.last_4_digits = p_last4) THEN
    INSERT INTO public.account_digit_aliases (account_id, user_id, last4, source)
    VALUES (p_account, p_user, p_last4, p_source)
    ON CONFLICT (account_id, last4) DO NOTHING;
  END IF;

  FOR v_id IN
    UPDATE public.inbound_emails e SET status = 'queued', attempts = 0, last_error = NULL
    WHERE e.user_id = p_user AND e.status = 'needs_review'
      AND e.event->>'accountLast4' = p_last4 AND e.event->>'currency' = v_currency
    RETURNING e.id
  LOOP
    PERFORM pgmq.send('inbound_emails', jsonb_build_object('email_id', v_id));
    v_count := v_count + 1;
  END LOOP;
  RETURN v_count;
END $$;

-- The signed-in user adds digits by hand (e.g. "my debit card for this account ends in 1234").
CREATE FUNCTION public.add_account_digits(p_account_id uuid, p_last4 text)
RETURNS integer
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
  IF p_last4 IS NULL OR p_last4 !~ '^\d{4}$' THEN
    RAISE EXCEPTION 'Escribe los 4 últimos dígitos' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.accounts a WHERE a.id = p_account_id AND a.user_id = v_user AND a.is_active) THEN
    RAISE EXCEPTION 'Cuenta no encontrada' USING ERRCODE = 'no_data_found';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.accounts a
    WHERE a.user_id = v_user AND a.is_active AND a.id <> p_account_id
      AND a.currency = (SELECT b.currency FROM public.accounts b WHERE b.id = p_account_id)
      AND (a.last_4_digits = p_last4
           OR EXISTS (SELECT 1 FROM public.account_digit_aliases d WHERE d.account_id = a.id AND d.last4 = p_last4))) THEN
    RAISE EXCEPTION 'Otra cuenta en esa moneda ya termina en %', p_last4 USING ERRCODE = 'unique_violation';
  END IF;
  RETURN public.ingest_learn_digits(v_user, p_account_id, p_last4, 'manual');
END $$;

-- Review queue: confirming an email on an account teaches its digits (same as before otherwise).
CREATE OR REPLACE FUNCTION public.resolve_inbound_email(p_email_id uuid, p_status text, p_transaction_id uuid DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_event jsonb;
  v_account uuid;
  v_account_currency text;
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
  WHERE id = p_email_id AND user_id = v_user AND status IN ('needs_review', 'unknown_template', 'failed')
  RETURNING event INTO v_event;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Este correo ya fue resuelto o no existe' USING ERRCODE = 'no_data_found';
  END IF;

  -- Learn the digits the email used for the account the user chose. Card payments involve two
  -- accounts and teach nothing; a currency mismatch teaches nothing either.
  IF p_status = 'recorded'
     AND v_event->>'eventType' IN ('purchase', 'fee', 'bill_payment', 'cash_withdrawal', 'transfer_out', 'transfer_in', 'reversal')
     AND v_event->>'accountLast4' ~ '^\d{4}$' THEN
    SELECT t.account_id, a.currency::text INTO v_account, v_account_currency
    FROM public.transactions t JOIN public.accounts a ON a.id = t.account_id
    WHERE t.id = p_transaction_id;
    IF v_account_currency = v_event->>'currency' THEN
      PERFORM public.ingest_learn_digits(v_user, v_account, v_event->>'accountLast4', 'learned');
    END IF;
  END IF;
END $$;

REVOKE ALL ON FUNCTION public.ingest_learn_digits(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.add_account_digits(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.add_account_digits(uuid, text) TO authenticated;
