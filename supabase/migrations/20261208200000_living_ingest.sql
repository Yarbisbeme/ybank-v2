-- Living ingest (docs/propuestas/ingesta-viva.md, owner 2026-12-08): movements that arrive by
-- email come with a readable name, a category and tags, instead of the bank's raw text and
-- nothing else. Four pieces, in this order for each field:
--   1. what the person taught (merchant_rules, learned when they edit such a movement);
--   2. the RD merchant catalog (merchant_catalog, reference data);
--   3. a template per kind of movement ("A QIK DOP", "Pago a Clásica Lafise"…).
-- Automatic tags (suscripción, quincena, fin de semana, en dólares) are added on top.
-- Only description, category and tags change: never amounts, accounts or balances.

-- ---------------------------------------------------------------- merchant key
-- The bank's text normalised: lower case, no accents, no punctuation, no tokens with digits
-- (references, branch numbers). "UBER *TRIP HELP.UBER.COM" -> "uber trip help uber com".
CREATE OR REPLACE FUNCTION public.merchant_key(p_text text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  SELECT nullif(btrim(regexp_replace(regexp_replace(regexp_replace(
    translate(lower(coalesce(p_text, '')), 'áéíóúüñàèìòù', 'aeiouunaeiou'),
    '[^a-z0-9]+', ' ', 'g'),
    '(^| )[a-z]*[0-9][a-z0-9]*', ' ', 'g'),
    ' +', ' ', 'g')), '')
$function$;

-- "SANDY MARIA" -> "Sandy Maria"; spaces collapsed.
CREATE OR REPLACE FUNCTION public.display_name(p_text text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  SELECT nullif(initcap(lower(btrim(regexp_replace(coalesce(p_text, ''), '\s+', ' ', 'g')))), '')
$function$;

-- transactions.match_key exists since the baseline and was never used: it now holds the merchant
-- or person key of a movement that came from an email.
COMMENT ON COLUMN public.transactions.match_key IS
  'merchant_key() of the merchant or person of a movement recorded from an email; what merchant_rules learn from.';
CREATE INDEX IF NOT EXISTS transactions_user_match_key_idx ON public.transactions (user_id, match_key) WHERE match_key IS NOT NULL;

-- ---------------------------------------------------------------- automatic tags
-- Tags the app creates are found by this key, so renaming one keeps it working.
ALTER TABLE public.tags ADD COLUMN IF NOT EXISTS auto_key text
  CHECK (auto_key IN ('subscription', 'payday', 'weekend', 'in_dollars'));
CREATE UNIQUE INDEX IF NOT EXISTS tags_user_auto_key_idx ON public.tags (user_id, auto_key) WHERE auto_key IS NOT NULL;
COMMENT ON COLUMN public.tags.auto_key IS 'Set on tags the app creates and puts by itself (living ingest); NULL for the person''s own.';

-- ---------------------------------------------------------------- RD merchant catalog
CREATE TABLE IF NOT EXISTS public.merchant_catalog (
  pattern text PRIMARY KEY CHECK (pattern = public.merchant_key(pattern)),
  label text,
  category_key text NOT NULL
);
COMMENT ON TABLE public.merchant_catalog IS
  'Reference data: a merchant_key() fragment (whole words) -> clean name and system category key. Longest match wins.';
ALTER TABLE public.merchant_catalog ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS merchant_catalog_read ON public.merchant_catalog;
CREATE POLICY merchant_catalog_read ON public.merchant_catalog FOR SELECT TO authenticated USING (true);
REVOKE INSERT, UPDATE, DELETE ON public.merchant_catalog FROM anon, authenticated;

INSERT INTO public.merchant_catalog (pattern, label, category_key) VALUES
  -- Supermarkets
  ('sirena', 'Sirena', 'groceries'),
  ('supermercado nacional', 'Supermercados Nacional', 'groceries'),
  ('supermercados nacional', 'Supermercados Nacional', 'groceries'),
  ('jumbo', 'Jumbo', 'groceries'),
  ('bravo', 'Bravo', 'groceries'),
  ('ole', 'Olé', 'groceries'),
  ('pricesmart', 'PriceSmart', 'groceries'),
  ('carrefour', 'Carrefour', 'groceries'),
  ('super pola', 'Supermercado Pola', 'groceries'),
  -- Pharmacies
  ('farmacia carol', 'Farmacia Carol', 'pharmacy'),
  ('carol', 'Farmacia Carol', 'pharmacy'),
  ('los hidalgos', 'Farmacia Los Hidalgos', 'pharmacy'),
  ('farmax', 'Farmax', 'pharmacy'),
  ('farmacia', NULL, 'pharmacy'),
  -- Fuel
  ('texaco', 'Texaco', 'fuel'),
  ('shell', 'Shell', 'fuel'),
  ('sunix', 'Sunix', 'fuel'),
  ('esso', 'Esso', 'fuel'),
  ('puma energy', 'Puma', 'fuel'),
  ('total energies', 'TotalEnergies', 'fuel'),
  -- Ride hailing and delivery
  ('uber', 'Uber', 'ride_hailing'),
  ('uber trip', 'Uber', 'ride_hailing'),
  ('indrive', 'inDrive', 'ride_hailing'),
  ('didi', 'DiDi', 'ride_hailing'),
  ('uber eats', 'Uber Eats', 'delivery'),
  ('pedidosya', 'PedidosYa', 'delivery'),
  ('pedidos ya', 'PedidosYa', 'delivery'),
  -- Fast food and coffee
  ('mcdonalds', 'McDonald''s', 'fast_food'),
  ('mc donalds', 'McDonald''s', 'fast_food'),
  ('burger king', 'Burger King', 'fast_food'),
  ('kfc', 'KFC', 'fast_food'),
  ('pizza hut', 'Pizza Hut', 'fast_food'),
  ('dominos', 'Domino''s', 'fast_food'),
  ('wendys', 'Wendy''s', 'fast_food'),
  ('taco bell', 'Taco Bell', 'fast_food'),
  ('subway', 'Subway', 'fast_food'),
  ('pollos victorina', 'Pollos Victorina', 'fast_food'),
  ('krispy kreme', 'Krispy Kreme', 'fast_food'),
  ('dunkin', 'Dunkin''', 'fast_food'),
  ('starbucks', 'Starbucks', 'restaurants'),
  -- Phone, internet, electricity
  ('claro', 'Claro', 'phone_plan'),
  ('altice', 'Altice', 'phone_plan'),
  ('edenorte', 'Edenorte', 'electricity'),
  ('edesur', 'Edesur', 'electricity'),
  ('edeeste', 'Edeeste', 'electricity'),
  -- Subscriptions and apps
  ('netflix', 'Netflix', 'subscriptions'),
  ('spotify', 'Spotify', 'subscriptions'),
  ('disney', 'Disney+', 'subscriptions'),
  ('hbo', 'HBO Max', 'subscriptions'),
  ('youtube', 'YouTube', 'subscriptions'),
  ('prime video', 'Prime Video', 'subscriptions'),
  ('amazon prime', 'Amazon Prime', 'subscriptions'),
  ('google one', 'Google One', 'subscriptions'),
  ('icloud', 'iCloud', 'subscriptions'),
  ('openai', 'ChatGPT', 'software_apps'),
  ('chatgpt', 'ChatGPT', 'software_apps'),
  ('apple com bill', 'Apple', 'software_apps'),
  ('google play', 'Google Play', 'software_apps'),
  ('microsoft', 'Microsoft', 'software_apps'),
  ('adobe', 'Adobe', 'software_apps'),
  -- Shopping
  ('amazon', 'Amazon', 'shopping'),
  ('temu', 'Temu', 'shopping'),
  ('shein', 'Shein', 'shopping'),
  ('aliexpress', 'AliExpress', 'shopping'),
  ('ebay', 'eBay', 'shopping'),
  ('plaza lama', 'Plaza Lama', 'shopping'),
  -- Going out, health, travel
  ('caribbean cinemas', 'Caribbean Cinemas', 'cinema'),
  ('palacio del cine', 'Palacio del Cine', 'cinema'),
  ('smart fit', 'Smart Fit', 'gym_sports'),
  ('body shop athletic', 'Body Shop Athletic Club', 'gym_sports'),
  ('jetblue', 'JetBlue', 'flights'),
  ('arajet', 'Arajet', 'flights'),
  ('american airlines', 'American Airlines', 'flights'),
  ('copa airlines', 'Copa Airlines', 'flights'),
  ('airbnb', 'Airbnb', 'lodging'),
  ('booking com', 'Booking.com', 'lodging')
ON CONFLICT (pattern) DO UPDATE SET label = EXCLUDED.label, category_key = EXCLUDED.category_key;

-- ---------------------------------------------------------------- what the person taught
CREATE TABLE IF NOT EXISTS public.merchant_rules (
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  match_key text NOT NULL,
  tx_type public.transaction_type NOT NULL,
  label text,
  category_id uuid REFERENCES public.categories (id) ON DELETE SET NULL,
  tag_ids uuid[] NOT NULL DEFAULT '{}',
  -- How many earlier movements the last lesson completed (for "Aprendí…, y actualicé N").
  last_applied_count int NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, match_key, tx_type)
);
COMMENT ON TABLE public.merchant_rules IS
  'Name, category and tags a person gave a merchant or person (by match_key and movement type); applied to the next emails.';
ALTER TABLE public.merchant_rules ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS merchant_rules_owner_all ON public.merchant_rules;
CREATE POLICY merchant_rules_owner_all ON public.merchant_rules FOR ALL TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

-- ---------------------------------------------------------------- tags
-- The person's tag for an automatic key, created the first time it is needed.
CREATE OR REPLACE FUNCTION public.auto_tag(p_user uuid, p_key text)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  v_name text := CASE p_key WHEN 'subscription' THEN 'suscripción' WHEN 'payday' THEN 'quincena'
                            WHEN 'weekend' THEN 'fin de semana' WHEN 'in_dollars' THEN 'en dólares' END;
  v_id uuid;
BEGIN
  SELECT t.id INTO v_id FROM public.tags t WHERE t.user_id = p_user AND t.auto_key = p_key;
  IF v_id IS NOT NULL THEN RETURN v_id; END IF;
  -- A tag the person already made with that name becomes the automatic one.
  SELECT t.id INTO v_id FROM public.tags t
  WHERE t.user_id = p_user AND t.auto_key IS NULL AND lower(btrim(ltrim(btrim(t.name), '#'))) = v_name
  ORDER BY t.id LIMIT 1;
  IF v_id IS NOT NULL THEN
    UPDATE public.tags SET auto_key = p_key WHERE id = v_id;
    RETURN v_id;
  END IF;
  INSERT INTO public.tags (user_id, name, auto_key) VALUES (p_user, v_name, p_key) RETURNING id INTO v_id;
  RETURN v_id;
END $function$;

-- ---------------------------------------------------------------- enrichment
-- Name, category, key and tags for a movement about to be recorded from an email. Returns
-- {description, category_id, match_key, tag_ids}; the caller saves the movement as usual.
CREATE OR REPLACE FUNCTION public.ingest_enrich(p_user uuid, p_event jsonb, p_tx jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  v_kind text := p_event->>'eventType';
  v_type text := p_tx->>'type';
  v_date date := (p_tx->>'date')::date;
  v_amount numeric := (p_tx->>'amount')::numeric;
  v_source uuid := (p_tx->>'account_id')::uuid;
  v_dest uuid := nullif(p_tx->>'transfer_to_account_id', '')::uuid;
  v_merchant text := nullif(btrim(p_event->>'merchant'), '');
  v_person text := nullif(btrim(p_event->>'counterpartyName'), '');
  v_key text;
  v_rule public.merchant_rules%ROWTYPE;
  v_cat_label text;
  v_cat_key text;
  v_desc text;
  v_category uuid;
  v_tags uuid[] := '{}';
  v_day int;
BEGIN
  -- Whose movement it is: the merchant, or the person on the other side of a transfer. Transfers
  -- between the person's own accounts have no key: a nickname ("Yarbis") names several accounts.
  v_key := CASE
    WHEN v_kind IN ('purchase', 'fee', 'bill_payment', 'reversal', 'cash_withdrawal') THEN public.merchant_key(v_merchant)
    WHEN v_kind = 'transfer_in' THEN public.merchant_key(v_person)
    WHEN v_kind = 'transfer_out' AND v_dest IS NULL THEN public.merchant_key(v_person)
  END;

  IF v_key IS NOT NULL THEN
    SELECT * INTO v_rule FROM public.merchant_rules r
    WHERE r.user_id = p_user AND r.match_key = v_key AND r.tx_type::text = v_type;
  END IF;
  -- The catalog names merchants, never people ("Carol" may be a person).
  IF v_key IS NOT NULL AND v_kind IN ('purchase', 'fee', 'bill_payment', 'reversal', 'cash_withdrawal') THEN
    SELECT c.label, c.category_key INTO v_cat_label, v_cat_key
    FROM public.merchant_catalog c
    WHERE ' ' || v_key || ' ' LIKE '% ' || c.pattern || ' %'
    ORDER BY length(c.pattern) DESC LIMIT 1;
  END IF;

  v_desc := CASE v_kind
    WHEN 'purchase' THEN coalesce(v_cat_label, public.display_name(v_merchant), 'Compra')
    WHEN 'bill_payment' THEN coalesce(v_cat_label, public.display_name(v_merchant), 'Pago de servicio')
    WHEN 'fee' THEN coalesce(v_cat_label, public.display_name(v_merchant),
      'Comisión de ' || (SELECT i.name FROM public.accounts a JOIN public.institutions i ON i.id = a.institution_id WHERE a.id = v_source),
      'Cargo bancario')
    WHEN 'reversal' THEN 'Devolución de ' || coalesce(v_cat_label, public.display_name(v_merchant), 'una compra')
    WHEN 'cash_withdrawal' THEN 'Retiro en cajero' || coalesce(' · ' || public.display_name(v_merchant), '')
    WHEN 'transfer_in' THEN coalesce('De ' || public.display_name(v_person), 'Transferencia recibida')
    WHEN 'transfer_out' THEN coalesce('A ' || (SELECT a.name FROM public.accounts a WHERE a.id = v_dest),
                                      'A ' || public.display_name(v_person), 'Transferencia enviada')
    WHEN 'card_payment' THEN coalesce('Pago a ' || (SELECT a.name FROM public.accounts a WHERE a.id = v_dest), 'Pago de tarjeta')
    ELSE p_tx->>'description'
  END;
  -- Only "PayPal" in a description changes how a transfer is classified (and taxed): keep it.
  IF coalesce(p_tx->>'description', '') ILIKE '%paypal%' AND v_desc NOT ILIKE '%paypal%' THEN
    v_desc := p_tx->>'description';
  END IF;

  v_category := coalesce(
    v_rule.category_id,
    -- Catalog categories are spending ones: a refund of an Amazon purchase is not Shopping.
    CASE WHEN v_type = 'expense' THEN (SELECT c.id FROM public.categories c WHERE c.user_id IS NULL AND c.key = v_cat_key) END,
    (SELECT c.id FROM public.categories c WHERE c.user_id IS NULL AND c.key =
       CASE v_kind WHEN 'fee' THEN 'bank_fees' WHEN 'reversal' THEN 'refunds' END));

  IF v_rule.label IS NOT NULL AND v_type IN ('expense', 'income') THEN
    v_desc := v_rule.label;
  ELSIF v_rule.label IS NOT NULL AND v_kind = 'transfer_out' AND v_dest IS NULL
        AND (v_rule.label ILIKE '%paypal%') = (coalesce(p_tx->>'description', '') ILIKE '%paypal%') THEN
    v_desc := v_rule.label;
  END IF;
  v_tags := coalesce(v_rule.tag_ids, '{}');

  -- Automatic tags.
  IF v_type = 'expense' THEN
    IF extract(isodow FROM v_date) IN (6, 7) THEN
      v_tags := v_tags || public.auto_tag(p_user, 'weekend');
    END IF;
    IF (SELECT a.currency::text FROM public.accounts a WHERE a.id = v_source) = 'USD' THEN
      v_tags := v_tags || public.auto_tag(p_user, 'in_dollars');
    END IF;
    -- The same merchant charged about the same (±10 %) 25 to 35 days earlier.
    IF v_key IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.transactions t
      WHERE t.user_id = p_user AND t.match_key = v_key AND t.type = 'expense'
        AND t.date BETWEEN v_date - 35 AND v_date - 25
        AND t.amount BETWEEN v_amount * 0.9 AND v_amount * 1.1) THEN
      v_tags := v_tags || public.auto_tag(p_user, 'subscription');
    END IF;
  ELSIF v_type = 'income' AND v_kind = 'transfer_in' AND v_key IS NOT NULL THEN
    -- Around the 15th or the end of the month, and the same sender paid in such a window before.
    v_day := extract(day FROM v_date);
    IF (v_day BETWEEN 13 AND 17 OR v_day >= 27 OR v_day <= 2) AND EXISTS (
      SELECT 1 FROM public.transactions t
      WHERE t.user_id = p_user AND t.match_key = v_key AND t.type = 'income'
        AND t.date BETWEEN v_date - 35 AND v_date - 10
        AND (extract(day FROM t.date) BETWEEN 13 AND 17 OR extract(day FROM t.date) >= 27 OR extract(day FROM t.date) <= 2)) THEN
      v_tags := v_tags || public.auto_tag(p_user, 'payday');
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'description', v_desc,
    'category_id', v_category,
    'match_key', v_key,
    'tag_ids', to_jsonb(ARRAY(SELECT DISTINCT unnest(v_tags))));
END $function$;

-- ---------------------------------------------------------------- match_key on save
-- ingest_record_event sets ybank.match_key around save_transaction (which does not take it).
CREATE OR REPLACE FUNCTION public.transactions_set_match_key()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
  IF coalesce(current_setting('ybank.match_key', true), '') <> '' THEN
    NEW.match_key := current_setting('ybank.match_key', true);
  END IF;
  RETURN NEW;
END $function$;
DROP TRIGGER IF EXISTS trg_transactions_set_match_key ON public.transactions;
CREATE TRIGGER trg_transactions_set_match_key BEFORE INSERT OR UPDATE ON public.transactions
  FOR EACH ROW EXECUTE FUNCTION public.transactions_set_match_key();

-- ---------------------------------------------------------------- learning
-- When the person edits a movement that came from an email, remember its name, category and
-- tags for that merchant or person, and complete their earlier movements that have no category
-- yet. Deferred to the end of the transaction: save_transaction writes the tags after the row.
-- Never from ingestion itself (ybank.origin is set then) nor from a background job (no user).
CREATE OR REPLACE FUNCTION public.learn_merchant_rule()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  v_tx public.transactions%ROWTYPE;
  v_tags uuid[];
  v_applied int := 0;
BEGIN
  IF auth.uid() IS DISTINCT FROM NEW.user_id
     OR coalesce(current_setting('ybank.origin', true), '') <> ''
     OR coalesce(current_setting('ybank.learning', true), '') = 'off' THEN
    RETURN NULL;
  END IF;
  SELECT * INTO v_tx FROM public.transactions t WHERE t.id = NEW.id;
  IF NOT FOUND OR v_tx.match_key IS NULL OR v_tx.is_balance_adjustment THEN RETURN NULL; END IF;

  -- Automatic tags depend on the day and amount, not on the merchant: they are not learned.
  SELECT coalesce(array_agg(tt.tag_id ORDER BY tt.tag_id), '{}') INTO v_tags
  FROM public.transaction_tags tt JOIN public.tags g ON g.id = tt.tag_id
  WHERE tt.transaction_id = v_tx.id AND g.auto_key IS NULL;

  -- Earlier movements of the same merchant or person, still without a category.
  IF v_tx.category_id IS NOT NULL THEN
    PERFORM set_config('ybank.learning', 'off', true);
    WITH done AS (
      UPDATE public.transactions p SET
        category_id = v_tx.category_id,
        description = CASE WHEN p.type IN ('expense', 'income') THEN v_tx.description ELSE p.description END
      WHERE p.user_id = v_tx.user_id AND p.match_key = v_tx.match_key AND p.type = v_tx.type
        AND p.category_id IS NULL AND p.id <> v_tx.id AND NOT p.is_balance_adjustment
      RETURNING p.id
    ), tagged AS (
      INSERT INTO public.transaction_tags (transaction_id, tag_id)
      SELECT d.id, g FROM done d CROSS JOIN unnest(v_tags) g
      ON CONFLICT DO NOTHING
    )
    SELECT count(*) INTO v_applied FROM done;
  END IF;

  INSERT INTO public.merchant_rules AS r (user_id, match_key, tx_type, label, category_id, tag_ids, last_applied_count, updated_at)
  VALUES (v_tx.user_id, v_tx.match_key, v_tx.type, v_tx.description, v_tx.category_id, v_tags, v_applied, now())
  ON CONFLICT (user_id, match_key, tx_type) DO UPDATE SET
    label = EXCLUDED.label, category_id = EXCLUDED.category_id, tag_ids = EXCLUDED.tag_ids,
    last_applied_count = EXCLUDED.last_applied_count, updated_at = now();
  RETURN NULL;
END $function$;
DROP TRIGGER IF EXISTS trg_transactions_learn_merchant_rule ON public.transactions;
CREATE CONSTRAINT TRIGGER trg_transactions_learn_merchant_rule AFTER UPDATE ON public.transactions
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (NEW.match_key IS NOT NULL)
  EXECUTE FUNCTION public.learn_merchant_rule();

-- ---------------------------------------------------------------- recording
-- Same as 20261203200000_ingest_pairing_window, plus ingest_enrich around save_transaction.
CREATE OR REPLACE FUNCTION public.ingest_record_event(p_user uuid, p_event jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  v_kind text := p_event->>'eventType';
  v_amount numeric := (p_event->>'amount')::numeric;
  v_currency text := p_event->>'currency';
  v_date date := (p_event->>'occurredOn')::date;
  v_last4 text := p_event->>'accountLast4';
  v_other_last4 text := p_event->>'counterpartyLast4';
  v_account uuid;
  v_other uuid;
  v_other_currency text;
  v_match uuid;
  v_suggest jsonb;
  v_out record;
  v_label text;
  v_tx jsonb;
  v_id uuid;
  v_enrich jsonb;
BEGIN
  IF v_amount IS NULL OR v_amount <= 0 OR v_currency IS NULL OR v_date IS NULL THEN
    PERFORM public.app_error('ybank.event_incomplete', 'Evento incompleto', '{}'::jsonb, 'check_violation');
  END IF;
  IF v_last4 IS NOT NULL THEN
    v_account := public.ingest_find_account(p_user, v_last4, v_currency);
    IF v_account IS NULL THEN
      PERFORM public.app_error('ybank.account_not_found_by_digits', format('No encontramos una cuenta %s terminada en %s', v_currency, v_last4), jsonb_build_object('currency', v_currency, 'last4', v_last4), 'no_data_found');
    END IF;
  ELSE
    -- The email does not name the account: the user's only checking/savings account at that bank.
    v_account := public.ingest_find_bank_account(p_user, p_event->>'bankId', v_currency);
    IF v_account IS NULL THEN
      PERFORM public.app_error('ybank.account_missing_in_email', format('El correo no dice la cuenta y no tienes una sola cuenta %s en este banco', v_currency), jsonb_build_object('currency', v_currency), 'no_data_found');
    END IF;
  END IF;

  v_label := coalesce(nullif(p_event->>'merchant', ''), nullif(p_event->>'counterpartyName', ''));
  CASE v_kind
    WHEN 'purchase' THEN
      v_tx := jsonb_build_object('type', 'expense', 'account_id', v_account, 'payment_method', 'card',
                                 'description', coalesce(v_label, 'Compra'));
    WHEN 'fee' THEN
      v_tx := jsonb_build_object('type', 'expense', 'account_id', v_account, 'payment_method', 'direct_debit',
                                 'description', coalesce(v_label, 'Cargo bancario'));
    WHEN 'bill_payment' THEN
      v_tx := jsonb_build_object('type', 'expense', 'account_id', v_account, 'payment_method', 'direct_debit',
                                 'description', coalesce(v_label, 'Pago de servicio'));
    WHEN 'transfer_in' THEN
      -- Already recorded as a transfer into this account (from the sending bank's email or by hand)?
      SELECT t.id INTO v_match
      FROM public.transactions t
      WHERE t.user_id = p_user
        AND t.type IN ('transfer', 'payment')
        AND t.transfer_to_account_id = v_account
        AND coalesce(t.target_amount, t.amount) = v_amount
        -- Sent before (or the day) it arrived; a day of slack for dates typed by hand.
        AND t.date BETWEEN v_date - 7 AND v_date + 1
        AND NOT EXISTS (SELECT 1 FROM public.inbound_emails e
                        WHERE e.transaction_id = t.id AND e.event->>'eventType' = 'transfer_in')
      ORDER BY abs(t.date - v_date), t.created_at
      LIMIT 1;
      IF v_match IS NOT NULL THEN
        SELECT t.date, t.account_id, a.name INTO v_out
        FROM public.transactions t JOIN public.accounts a ON a.id = t.account_id
        WHERE t.id = v_match;
        -- A day apart at most: the same money, joined on its own.
        IF v_out.date >= v_date - 1 THEN
          PERFORM set_config('ybank.ingest_paired', 'on', true);
          RETURN v_match;
        END IF;
        -- Two to seven days (ACH, a weekend): it may be that transfer or another one for the same
        -- amount whose own sending email never came. The user decides; nothing is recorded yet.
        PERFORM public.app_error('ybank.own_transfer_to_confirm',
          format('Parece que es tu transferencia del %s desde %s: confírmala', to_char(v_out.date, 'DD/MM/YYYY'), v_out.name),
          jsonb_build_object('transactionId', v_match, 'linked', true,
                             'sourceAccountId', v_out.account_id, 'sourceAccountName', v_out.name,
                             'destinationAccountId', v_account, 'date', v_out.date),
          'check_violation');
      END IF;
      -- A transfer the user sent from another of their accounts, for the same amount, whose
      -- destination the sending bank never said (Scotiabank's "Transferencias a terceros" also
      -- covers the user's own accounts at other banks; ACH arrives hours or days later). Recorded as
      -- a third party, or still waiting in the inbox: never a second movement, the user confirms
      -- it is the same money (doc 06 §5.9).
      SELECT 'transaction' AS kind, t.id, t.account_id AS source_id, t.date INTO v_out
      FROM public.transactions t JOIN public.accounts a ON a.id = t.account_id
      WHERE t.user_id = p_user
        AND t.type = 'transfer'
        AND t.transfer_to_account_id IS NULL
        AND t.account_id <> v_account
        AND a.currency::text = v_currency
        AND coalesce(t.target_amount, t.amount) = v_amount
        AND t.date BETWEEN v_date - 7 AND v_date + 1
        AND NOT EXISTS (SELECT 1 FROM public.inbound_emails e
                        WHERE e.transaction_id = t.id AND e.event->>'eventType' = 'transfer_in')
      ORDER BY abs(t.date - v_date), t.created_at
      LIMIT 1;
      IF v_out.id IS NULL THEN
        SELECT 'email' AS kind, e.id, NULL::uuid AS source_id, (e.event->>'occurredOn')::date AS date INTO v_out
        FROM public.inbound_emails e
        WHERE e.user_id = p_user AND e.status = 'needs_review' AND e.reason_code = 'transfer_destination_unknown'
          AND e.event->>'currency' = v_currency
          AND (e.event->>'amount')::numeric = v_amount
          AND (e.event->>'occurredOn')::date BETWEEN v_date - 7 AND v_date + 1
        ORDER BY abs((e.event->>'occurredOn')::date - v_date), e.received_at
        LIMIT 1;
        IF v_out.id IS NOT NULL THEN
          v_out.source_id := (SELECT (r.reason_params->>'sourceAccountId')::uuid FROM public.inbound_emails r WHERE r.id = v_out.id);
        END IF;
      END IF;
      IF v_out.id IS NOT NULL AND v_out.source_id IS NOT NULL AND v_out.source_id <> v_account THEN
        PERFORM public.app_error('ybank.own_transfer_to_confirm',
          format('Parece que es tu transferencia del %s desde %s: confírmala', to_char(v_out.date, 'DD/MM/YYYY'),
                 (SELECT a.name FROM public.accounts a WHERE a.id = v_out.source_id)),
          jsonb_build_object(CASE WHEN v_out.kind = 'transaction' THEN 'transactionId' ELSE 'outgoingEmailId' END, v_out.id,
                             'sourceAccountId', v_out.source_id,
                             'sourceAccountName', (SELECT a.name FROM public.accounts a WHERE a.id = v_out.source_id),
                             'destinationAccountId', v_account, 'date', v_out.date),
          'check_violation');
      END IF;
      v_tx := jsonb_build_object('type', 'income', 'account_id', v_account, 'payment_method', 'transfer',
                                 'description', coalesce(v_label, 'Transferencia recibida'));
    WHEN 'reversal' THEN
      v_tx := jsonb_build_object('type', 'income', 'account_id', v_account, 'payment_method', 'card',
                                 'description', coalesce(v_label, 'Reverso'));
    WHEN 'cash_withdrawal' THEN
      SELECT CASE WHEN count(*) = 1 THEN min(a.id::text)::uuid END INTO v_other
      FROM public.accounts a
      WHERE a.user_id = p_user AND a.is_active AND a.type = 'cash' AND a.currency::text = v_currency;
      IF v_other IS NULL THEN
        PERFORM public.app_error('ybank.no_cash_account', format('Retiro de cajero: no hay una única cuenta de efectivo en %s', v_currency), jsonb_build_object('currency', v_currency), 'no_data_found');
      END IF;
      v_tx := jsonb_build_object('type', 'transfer', 'account_id', v_account, 'transfer_to_account_id', v_other,
                                 'payment_method', 'cash',
                                 'description', 'Retiro de cajero' || coalesce(' · ' || nullif(p_event->>'merchant', ''), ''));
    WHEN 'transfer_out' THEN
      -- To one of the user's own accounts when the counterparty is recognised, otherwise to a
      -- third party (save_transaction applies the DGII tax).
      v_other := CASE WHEN v_other_last4 IS NOT NULL THEN public.ingest_find_account(p_user, v_other_last4, v_currency) END;
      -- Destination digits unknown: the beneficiary nickname ("cliente apap") may still say it is
      -- the user's own account (doc 06 §5.6). A nickname the user confirmed records on its own;
      -- a nickname that starts like the user's first name goes to review with a suggestion.
      IF v_other IS NULL AND nullif(p_event->>'counterpartyName', '') IS NOT NULL THEN
        SELECT b.account_id INTO v_other
        FROM public.beneficiary_aliases b JOIN public.accounts a ON a.id = b.account_id
        WHERE b.user_id = p_user AND b.nickname_key = public.normalize_nickname(p_event->>'counterpartyName')
          AND a.is_active AND a.currency::text = v_currency;
        IF v_other IS NULL AND public.nickname_is_own(p_user, p_event->>'counterpartyName') THEN
          v_suggest := public.nickname_bank_account(p_user, p_event->>'counterpartyName', v_currency);
          PERFORM public.app_error('ybank.own_account_to_confirm',
            format('La transferencia a "%s" parece ir a una cuenta tuya: confírmala', p_event->>'counterpartyName'),
            jsonb_build_object('nickname', p_event->>'counterpartyName',
                               'suggestedAccountId', v_suggest->>'accountId', 'bankName', v_suggest->>'bankName'),
            'check_violation');
        END IF;
      END IF;
      IF v_other IS NULL AND v_other_last4 IS NULL AND nullif(p_event->>'counterpartyName', '') IS NULL THEN
        PERFORM public.app_error('ybank.transfer_destination_unknown',
          'El correo no dice a dónde fue la transferencia: dinos si fue a una cuenta tuya o a un tercero',
          jsonb_build_object('sourceAccountId', v_account,
                             'sourceAccountName', (SELECT a.name FROM public.accounts a WHERE a.id = v_account))
            -- Where the user usually sends from this account: the inbox offers it first (§5.9).
            || coalesce(public.usual_own_destination(p_user, v_account), '{}'::jsonb),
          'check_violation');
      END IF;
      v_tx := jsonb_build_object('type', 'transfer', 'account_id', v_account, 'transfer_to_account_id', v_other,
                                 'payment_method', 'transfer', 'description', coalesce(v_label, 'Transferencia enviada'));
      IF v_other IS NOT NULL THEN
        -- The same transfer, already there (entered by hand)?
        SELECT t.id INTO v_match
        FROM public.transactions t
        WHERE t.user_id = p_user
          AND t.type IN ('transfer', 'payment')
          AND t.account_id = v_account
          AND t.transfer_to_account_id = v_other
          AND coalesce(t.target_amount, t.amount) = v_amount
          AND t.date BETWEEN v_date - 3 AND v_date + 3
          AND NOT EXISTS (SELECT 1 FROM public.inbound_emails e
                          WHERE e.transaction_id = t.id AND e.event->>'eventType' = 'transfer_out')
        ORDER BY abs(t.date - v_date), t.created_at
        LIMIT 1;
        IF v_match IS NOT NULL THEN
          PERFORM set_config('ybank.ingest_paired', 'on', true);
          RETURN v_match;
        END IF;
        -- The receiving bank's email came first and was recorded as income: turn it into this
        -- transfer instead of adding a second movement. Only incomes that came from such an email.
        SELECT t.id INTO v_match
        FROM public.transactions t
        JOIN public.inbound_emails e ON e.transaction_id = t.id AND e.event->>'eventType' = 'transfer_in'
        WHERE t.user_id = p_user
          AND t.type = 'income'
          AND t.account_id = v_other
          AND t.amount = v_amount
          -- Money does not arrive before it is sent: at most a day earlier (a notice at 23:59, the
          -- sending bank's email after midnight), not three.
          AND t.date BETWEEN v_date - 1 AND v_date + 3
          -- An email that says who sent it must look like the user (a Toke from someone else is not
          -- this transfer).
          AND (nullif(e.event->>'counterpartyName', '') IS NULL OR public.nickname_is_own(p_user, e.event->>'counterpartyName'))
        ORDER BY abs(t.date - v_date), t.created_at
        LIMIT 1;
        IF v_match IS NOT NULL THEN
          v_tx := v_tx || jsonb_build_object('id', v_match);
          PERFORM set_config('ybank.ingest_paired', 'on', true);
        END IF;
      END IF;
    WHEN 'card_payment' THEN
      v_other := public.ingest_find_account(p_user, v_other_last4, v_currency);
      IF v_other IS NULL AND v_other_last4 ~ '^\d{4}$' THEN
        -- The other side may hold another currency (a US$ card paid from a peso account).
        SELECT CASE WHEN count(*) = 1 THEN min(a.currency::text) END INTO v_other_currency
        FROM public.accounts a
        WHERE a.user_id = p_user AND a.is_active AND a.last_4_digits = v_other_last4;
        IF v_other_currency IS NOT NULL AND v_other_currency <> v_currency THEN
          PERFORM public.app_error('ybank.cross_currency_card_payment', format('Pago de tarjeta entre monedas (%s desde una cuenta en %s): confírmalo con la tasa del banco', v_currency, v_other_currency), jsonb_build_object('currency', v_currency, 'accountCurrency', v_other_currency), 'check_violation');
        END IF;
      END IF;
      IF v_other IS NULL THEN
        PERFORM public.app_error('ybank.counterparty_not_found', format('No encontramos la otra cuenta del pago (terminada en %s)', coalesce(v_other_last4, '(sin número)')), jsonb_build_object('last4', coalesce(v_other_last4, '(sin número)')), 'no_data_found');
      END IF;
      -- The email may come from the card (payment received) or from the bank account (payment sent).
      IF (SELECT a.type FROM public.accounts a WHERE a.id = v_account) = 'credit_card' THEN
        v_tx := jsonb_build_object('account_id', v_other, 'transfer_to_account_id', v_account);
      ELSE
        v_tx := jsonb_build_object('account_id', v_account, 'transfer_to_account_id', v_other);
      END IF;
      IF (SELECT a.type FROM public.accounts a WHERE a.id = (v_tx->>'transfer_to_account_id')::uuid) <> 'credit_card' THEN
        PERFORM public.app_error('ybank.card_payment_without_card', 'El pago de tarjeta no tiene una tarjeta de destino', '{}'::jsonb, 'check_violation');
      END IF;
      v_tx := v_tx || jsonb_build_object('type', 'transfer', 'payment_method', 'transfer', 'description', 'Pago de tarjeta');
    ELSE
      PERFORM public.app_error('ybank.event_not_recordable', format('Este tipo de aviso no se registra solo (%s)', coalesce(v_kind, 'sin tipo')), jsonb_build_object('eventType', coalesce(v_kind, 'sin tipo')), 'check_violation');
  END CASE;

  v_tx := v_tx || jsonb_build_object('amount', v_amount, 'date', v_date);

  -- Living ingest: a readable name, a category and tags (what the person taught, the RD merchant
  -- catalog, then a template). Never the amounts or the accounts.
  v_enrich := public.ingest_enrich(p_user, p_event, v_tx);
  v_tx := v_tx || jsonb_build_object('description', v_enrich->>'description')
               || CASE WHEN v_enrich->>'category_id' IS NOT NULL
                       THEN jsonb_build_object('category_id', v_enrich->>'category_id') ELSE '{}'::jsonb END;

  -- Act as the owner. Transaction-local, and rolled back with the caller's subtransaction on error.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', p_user::text, true);
  PERFORM set_config('ybank.match_key', coalesce(v_enrich->>'match_key', ''), true);
  v_id := public.save_transaction(v_tx);
  PERFORM set_config('ybank.match_key', '', true);
  -- Added to whatever tags the movement had (a paired income keeps its own).
  INSERT INTO public.transaction_tags (transaction_id, tag_id)
  SELECT v_id, t::uuid FROM jsonb_array_elements_text(coalesce(v_enrich->'tag_ids', '[]'::jsonb)) t
  ON CONFLICT DO NOTHING;
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  RETURN v_id;
END $function$;

-- ---------------------------------------------------------------- backfill
-- Movements that already came from an email get their key (same rule as ingest_enrich), and
-- what people already corrected on them becomes their first lessons. Only match_key changes:
-- the balance trigger undoes and re-applies the same amounts (no movement changes its balance),
-- and no user is acting, so nothing is learned or applied here.
UPDATE public.transactions t
SET match_key = public.merchant_key(CASE
  WHEN e.event->>'eventType' IN ('purchase', 'fee', 'bill_payment', 'reversal', 'cash_withdrawal') THEN e.event->>'merchant'
  WHEN e.event->>'eventType' = 'transfer_in' AND t.type = 'income' THEN e.event->>'counterpartyName'
  WHEN e.event->>'eventType' = 'transfer_out' AND t.transfer_to_account_id IS NULL THEN e.event->>'counterpartyName'
END)
FROM public.inbound_emails e
WHERE e.transaction_id = t.id
  AND t.match_key IS NULL
  AND NOT t.is_balance_adjustment
  AND public.merchant_key(CASE
    WHEN e.event->>'eventType' IN ('purchase', 'fee', 'bill_payment', 'reversal', 'cash_withdrawal') THEN e.event->>'merchant'
    WHEN e.event->>'eventType' = 'transfer_in' AND t.type = 'income' THEN e.event->>'counterpartyName'
    WHEN e.event->>'eventType' = 'transfer_out' AND t.transfer_to_account_id IS NULL THEN e.event->>'counterpartyName'
  END) IS NOT NULL;

INSERT INTO public.merchant_rules (user_id, match_key, tx_type, label, category_id, tag_ids)
SELECT DISTINCT ON (t.user_id, t.match_key, t.type)
  t.user_id, t.match_key, t.type, t.description, t.category_id,
  coalesce((SELECT array_agg(tt.tag_id ORDER BY tt.tag_id) FROM public.transaction_tags tt WHERE tt.transaction_id = t.id), '{}')
FROM public.transactions t
WHERE t.match_key IS NOT NULL AND t.category_id IS NOT NULL AND NOT t.is_balance_adjustment
ORDER BY t.user_id, t.match_key, t.type, t.updated_at DESC
ON CONFLICT (user_id, match_key, tx_type) DO NOTHING;
