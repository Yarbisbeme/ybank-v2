-- Phase D extras (migration 20261209600000): archivedMatch in statement_preview, rememberDigits in
-- statement_apply. Run against a LOCAL database only; rolled back. Fictitious data.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-0000000000d1', 'phase-d-extras-a@test.local'),
  ('00000000-0000-0000-0000-0000000000d2', 'phase-d-extras-b@test.local');

INSERT INTO public.accounts (id, user_id, name, type, currency, initial_balance, current_balance, last_4_digits, institution_id, is_active) VALUES
  -- user A, archived: a BHD savings ·4444; a LAFISE savings known only by the alias ·4545;
  -- two archived APAP accounts that both answer to ·4646 (ambiguous).
  ('d0000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000d1', 'BHD vieja', 'savings', 'DOP', 0, 0, '4444',
    (SELECT id FROM public.institutions WHERE bank_code = 'bhd'), false),
  ('d0000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000d1', 'LAFISE vieja', 'savings', 'DOP', 0, 0, NULL,
    (SELECT id FROM public.institutions WHERE bank_code = 'lafise'), false),
  ('d0000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000000d1', 'APAP vieja uno', 'savings', 'DOP', 0, 0, '4646',
    (SELECT id FROM public.institutions WHERE bank_code = 'apap'), false),
  ('d0000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-0000000000d1', 'APAP vieja dos', 'checking', 'DOP', 0, 0, '4646',
    (SELECT id FROM public.institutions WHERE bank_code = 'apap'), false),
  -- user A, active: a BHD savings ·0001 (its plastic changed), a Popular savings ·7777, and a
  -- Banreservas savings ·0003 whose current debit card is ·3030.
  ('d0000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-0000000000d1', 'BHD Ahorro', 'savings', 'DOP', 0, 0, '0001',
    (SELECT id FROM public.institutions WHERE bank_code = 'bhd'), true),
  ('d0000000-0000-0000-0000-000000000006', '00000000-0000-0000-0000-0000000000d1', 'Popular Ahorro', 'savings', 'DOP', 0, 0, '7777',
    (SELECT id FROM public.institutions WHERE bank_code = 'popular'), true),
  ('d0000000-0000-0000-0000-000000000007', '00000000-0000-0000-0000-0000000000d1', 'Banreservas Ahorro', 'savings', 'DOP', 0, 0, '0003',
    (SELECT id FROM public.institutions WHERE bank_code = 'banreservas'), true),
  -- user B, archived: a BHD savings ·4747.
  ('d0000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000d2', 'B BHD vieja', 'savings', 'DOP', 0, 0, '4747',
    (SELECT id FROM public.institutions WHERE bank_code = 'bhd'), false);

-- user A, archived: a dual QIK card, peso side ·5150 and its dollar side ·5151.
INSERT INTO public.accounts (id, user_id, name, type, currency, initial_balance, current_balance, last_4_digits, institution_id, is_active, linked_card_id) VALUES
  ('d0000000-0000-0000-0000-000000000008', '00000000-0000-0000-0000-0000000000d1', 'QIK vieja', 'credit_card', 'DOP', 0, 0, '5150',
    (SELECT id FROM public.institutions WHERE bank_code = 'qik'), false, NULL),
  ('d0000000-0000-0000-0000-000000000009', '00000000-0000-0000-0000-0000000000d1', 'QIK vieja USD', 'credit_card', 'USD', 0, 0, '5151',
    (SELECT id FROM public.institutions WHERE bank_code = 'qik'), false, 'd0000000-0000-0000-0000-000000000008');

INSERT INTO public.account_digit_aliases (account_id, user_id, last4, source, is_current) VALUES
  ('d0000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000d1', '4545', 'manual', false),
  ('d0000000-0000-0000-0000-000000000007', '00000000-0000-0000-0000-0000000000d1', '3030', 'manual', true);

-- A pending email of user A that names ·9012: after remembering, it still waits (counted, not recorded).
INSERT INTO public.inbound_emails (user_id, dedupe_key, status, reason_code, event) VALUES
  ('00000000-0000-0000-0000-0000000000d1', 'phase-d-extras-1', 'needs_review', 'account_not_found_by_digits',
   jsonb_build_object('accountLast4', '9012', 'currency', 'DOP'));

SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000d1","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

CREATE FUNCTION pg_temp.stmt(p_bank text, p_last4 text, p_currency text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('sourceFormat', 'pdf', 'bankId', p_bank, 'product', 'account', 'last4', p_last4, 'currency', p_currency,
    'periodStart', '2026-11-01', 'periodEnd', '2026-11-30', 'openingBalance', '0.00', 'closingBalance', '500.00',
    'lines', jsonb_build_array(
      jsonb_build_object('index', 0, 'date', '2026-11-10', 'amount', '500.00', 'direction', 'credit', 'description', 'CREDITO DEMO')))
$$;

-- ============ archivedMatch (statement_preview) ============
DO $$
DECLARE v_prev jsonb;
BEGIN
  -- A1. The statement of an archived account (own digits): reactivate, not a duplicate.
  v_prev := public.statement_preview(pg_temp.stmt('bhd', '4444', 'DOP'));
  PERFORM pg_temp.eq(v_prev->>'accountStatus', 'not_found', 'A1 no active account answers to ·4444');
  PERFORM pg_temp.eq(v_prev->'archivedMatch'->>'id', 'd0000000-0000-0000-0000-000000000001', 'A1 the archived BHD ·4444 is offered');
  PERFORM pg_temp.eq(v_prev->'archivedMatch'->>'name' || ' ' || (v_prev->'archivedMatch'->>'type') || ' ' || (v_prev->'archivedMatch'->>'currency') || ' ' || (v_prev->'archivedMatch'->>'last4'),
    'BHD vieja savings DOP 4444', 'A1 with its name, type, currency and digits');
  PERFORM pg_temp.eq(v_prev->'newAccount' IS NOT NULL, true, 'A1 creating another account is still offered');

  -- A2. Known only by an alias.
  v_prev := public.statement_preview(pg_temp.stmt('lafise', '4545', 'DOP'));
  PERFORM pg_temp.eq(v_prev->'archivedMatch'->>'id', 'd0000000-0000-0000-0000-000000000002', 'A2 an archived account found by its alias');

  -- A3. Other digits, or other currency: no archived match.
  v_prev := public.statement_preview(pg_temp.stmt('bhd', '4949', 'DOP'));
  PERFORM pg_temp.eq(v_prev->'archivedMatch', 'null'::jsonb, 'A3 other digits: nothing archived is offered');
  v_prev := public.statement_preview(pg_temp.stmt('bhd', '4444', 'USD'));
  PERFORM pg_temp.eq(v_prev->'archivedMatch', 'null'::jsonb, 'A3 same digits in another currency: nothing archived is offered');

  -- A4. Two archived accounts answer: ambiguous, nothing offered.
  v_prev := public.statement_preview(pg_temp.stmt('apap', '4646', 'DOP'));
  PERFORM pg_temp.eq(v_prev->'archivedMatch', 'null'::jsonb, 'A4 two archived accounts with ·4646: nothing offered');

  -- A5. No digits on the statement: never by bank alone (LAFISE has only the archived account).
  v_prev := public.statement_preview(pg_temp.stmt('lafise', NULL, 'DOP') - 'last4');
  PERFORM pg_temp.eq(v_prev->>'accountStatus', 'not_found', 'A5 no active LAFISE account');
  PERFORM pg_temp.eq(v_prev->'archivedMatch', 'null'::jsonb, 'A5 without digits the bank alone does not pick an archived account');

  -- A6. Another person's archived account is never seen.
  v_prev := public.statement_preview(pg_temp.stmt('bhd', '4747', 'DOP'));
  PERFORM pg_temp.eq(v_prev->'archivedMatch', 'null'::jsonb, 'A6 another user''s archived ·4747 is never offered');

  -- A8. The dollar side of an archived dual card: the card to reactivate is its peso (primary) side.
  v_prev := public.statement_preview(pg_temp.stmt('qik', '5151', 'USD'));
  PERFORM pg_temp.eq(v_prev->'archivedMatch'->>'id', 'd0000000-0000-0000-0000-000000000008', 'A8 a dual card is reactivated through its primary side');

  -- A7. Reactivate with the existing RPC, preview again: now it is that account.
  PERFORM public.reactivate_account((public.statement_preview(pg_temp.stmt('bhd', '4444', 'DOP'))->'archivedMatch'->>'id')::uuid);
  v_prev := public.statement_preview(pg_temp.stmt('bhd', '4444', 'DOP'));
  PERFORM pg_temp.eq(v_prev->'account'->>'id', 'd0000000-0000-0000-0000-000000000001', 'A7 after reactivating, the statement compares against it');
  PERFORM pg_temp.eq(v_prev->'archivedMatch', NULL::jsonb, 'A7 and no archived match is offered any more');
END $$;

-- ============ rememberDigits (statement_apply) ============
DO $$
DECLARE
  v_res jsonb;
  v_err text;
  v_imports bigint;
BEGIN
  -- R1. "Es de una cuenta que ya tengo": BHD Ahorro ·0001 now shows ·9012. Remember it.
  v_res := public.statement_apply(pg_temp.stmt('bhd', '9012', 'DOP') || jsonb_build_object('accountId', 'd0000000-0000-0000-0000-000000000005'),
    jsonb_build_object('rememberDigits', true));
  PERFORM pg_temp.eq(v_res->>'rememberedDigits', '9012', 'R1 the statement''s digits are remembered');
  PERFORM pg_temp.eq((v_res->>'pendingEmailsWithDigits')::int, 1, 'R1 one pending email uses them (it stays in the inbox)');
  PERFORM pg_temp.eq((SELECT source || ' ' || is_current FROM public.account_digit_aliases
                      WHERE account_id = 'd0000000-0000-0000-0000-000000000005' AND last4 = '9012'),
    'statement false', 'R1 as an alias from the statement, never the current debit card');
  PERFORM pg_temp.eq((SELECT count(*) FROM public.inbound_emails WHERE dedupe_key = 'phase-d-extras-1' AND status = 'needs_review'), 1::bigint,
    'R1 the pending email is not recorded on its own');
  PERFORM pg_temp.eq((SELECT id FROM public.statement_resolve_account(NULL, '9012', 'bhd', 'DOP')), 'd0000000-0000-0000-0000-000000000005'::uuid,
    'R1 the next statement with ·9012 finds the account on its own');

  -- R2. A card that already has a current debit card keeps it: the statement's alias is not current.
  v_res := public.statement_apply(pg_temp.stmt('banreservas', '3131', 'DOP') || jsonb_build_object('accountId', 'd0000000-0000-0000-0000-000000000007'),
    jsonb_build_object('rememberDigits', true));
  PERFORM pg_temp.eq((SELECT string_agg(last4 || ':' || is_current, ',' ORDER BY last4) FROM public.account_digit_aliases
                      WHERE account_id = 'd0000000-0000-0000-0000-000000000007'),
    '3030:true,3131:false', 'R2 the current debit card ·3030 stays current');

  -- R3. Digits of another active account in that currency are refused, and nothing is applied.
  SELECT count(*) INTO v_imports FROM public.statement_imports;
  BEGIN
    PERFORM public.statement_apply(pg_temp.stmt('bhd', '7777', 'DOP') || jsonb_build_object('accountId', 'd0000000-0000-0000-0000-000000000005'),
      jsonb_build_object('rememberDigits', true));
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_err = PG_EXCEPTION_DETAIL;
  END;
  PERFORM pg_temp.eq(v_err::jsonb->>'code', 'ybank.account_digits_taken', 'R3 ·7777 belongs to Popular Ahorro: refused with its key');
  PERFORM pg_temp.eq((SELECT count(*) FROM public.statement_imports), v_imports, 'R3 and nothing of the statement was applied');

  -- R4. Without the decision, nothing is remembered.
  v_res := public.statement_apply(pg_temp.stmt('bhd', '9393', 'DOP') || jsonb_build_object('accountId', 'd0000000-0000-0000-0000-000000000005'),
    '{}'::jsonb);
  PERFORM pg_temp.eq(v_res->>'rememberedDigits', NULL, 'R4 no decision: nothing remembered');
  PERFORM pg_temp.eq((SELECT count(*) FROM public.account_digit_aliases WHERE last4 = '9393'), 0::bigint, 'R4 no alias row');

  -- R5. Digits the account already has: nothing to do.
  v_res := public.statement_apply(pg_temp.stmt('bhd', '0001', 'DOP') || jsonb_build_object('accountId', 'd0000000-0000-0000-0000-000000000005'),
    jsonb_build_object('rememberDigits', true));
  PERFORM pg_temp.eq(v_res->>'rememberedDigits', NULL, 'R5 its own digits: nothing new remembered');
  v_res := public.statement_apply(pg_temp.stmt('bhd', '9012', 'DOP') || jsonb_build_object('accountId', 'd0000000-0000-0000-0000-000000000005'),
    jsonb_build_object('rememberDigits', true));
  PERFORM pg_temp.eq(v_res->>'rememberedDigits', NULL, 'R5 an alias it already has: nothing new remembered');

  PERFORM pg_temp.eq((SELECT count(*) FROM public.account_balance_check() WHERE difference <> 0), 0::bigint, 'every balance matches its history');
END $$;

ROLLBACK;
