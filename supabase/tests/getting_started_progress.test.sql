-- getting_started_progress() for the "Primeros pasos" guide (migration 20261208500000). Run against
-- a LOCAL database only; rolled back. Fictitious data.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

-- The five flags as "accounts emails statement move style", 1 or 0.
CREATE FUNCTION pg_temp.flags() RETURNS text LANGUAGE sql AS $$
  SELECT concat_ws(' ', accounts::int, emails::int, statement::int, move::int, style::int) FROM public.getting_started_progress()
$$;

INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000a7', 'steps@test.local');
INSERT INTO public.profiles (id) VALUES ('00000000-0000-0000-0000-0000000000a7') ON CONFLICT (id) DO NOTHING;
-- Onboarding: the main account (a dual card, with its dollar side) next to the default cash account.
INSERT INTO public.accounts (id, user_id, name, type, currency, credit_limit, initial_balance, current_balance, color, card_finish) VALUES
  ('a7000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a7', 'Principal', 'credit_card', 'DOP', 20000, 0, 0, '#123456', 'metal');
INSERT INTO public.accounts (id, user_id, name, type, currency, initial_balance, current_balance, linked_card_id) VALUES
  ('a7000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000a7', 'Principal USD', 'credit_card', 'USD', 0, 0, 'a7000000-0000-0000-0000-000000000001');
UPDATE public.profiles SET primary_account_id = 'a7000000-0000-0000-0000-000000000001' WHERE id = '00000000-0000-0000-0000-0000000000a7';

SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a7","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

SELECT pg_temp.eq((SELECT count(*) FROM public.accounts WHERE type = 'cash'), 1::bigint, 'setup: sign-up made the cash account');
SELECT pg_temp.eq(pg_temp.flags(), '0 0 0 0 0', 'G0 right after onboarding nothing is done (a bank colour or finish at creation is not styling)');

-- move: an adjustment is not a movement; an expense is.
SELECT public.set_account_balance((SELECT id FROM public.accounts WHERE type = 'cash'), 500) IS NOT NULL;
SELECT pg_temp.eq(pg_temp.flags(), '0 0 0 0 0', 'G1 a balance adjustment is not a movement');
SELECT public.save_transaction(jsonb_build_object('type', 'expense', 'account_id', (SELECT id FROM public.accounts WHERE type = 'cash'),
  'amount', 50, 'description', 'Café', 'date', '2026-12-08')) IS NOT NULL;
SELECT pg_temp.eq(pg_temp.flags(), '0 0 0 1 0', 'G1 an expense is (and moving a balance does not mark a card as styled)');

-- accounts: one beyond onboarding, even imported with a random finish (which is not styling).
INSERT INTO public.accounts (user_id, name, type, currency, initial_balance, current_balance, card_finish)
VALUES ('00000000-0000-0000-0000-0000000000a7', 'Ahorro', 'savings', 'DOP', 1000, 1000, 'holo');
SELECT pg_temp.eq(pg_temp.flags(), '1 0 0 1 0', 'G2 a new account counts; its design at creation does not');

-- style: the person changes how an existing card looks.
UPDATE public.accounts SET card_finish = 'holo' WHERE id = 'a7000000-0000-0000-0000-000000000001';
SELECT pg_temp.eq(pg_temp.flags(), '1 0 0 1 1', 'G3 changing a card''s finish is styling');

RESET ROLE;
-- emails: Gmail's forwarding confirmation does not count; a bank email does.
INSERT INTO public.inbound_emails (user_id, dedupe_key, status, template_id, reason_code)
VALUES ('00000000-0000-0000-0000-0000000000a7', 'g-confirm', 'ignored', 'forwarding-confirmation', 'gmail_forwarding_confirmation');
SET LOCAL ROLE authenticated;
SELECT pg_temp.eq(pg_temp.flags(), '1 0 0 1 1', 'G4 a forwarding confirmation is not a bank email');
RESET ROLE;
INSERT INTO public.inbound_emails (user_id, dedupe_key, status, bank_id, template_id)
VALUES ('00000000-0000-0000-0000-0000000000a7', 'bank-1', 'recorded', 'demo', 'purchase');
-- statement: a statement that was applied (a preview left pending does not count).
INSERT INTO public.statement_imports (user_id, account_id, source_format, period_start, period_end, currency, status)
VALUES ('00000000-0000-0000-0000-0000000000a7', 'a7000000-0000-0000-0000-000000000001', 'pdf', '2026-11-01', '2026-11-30', 'DOP', 'pending_review');
SET LOCAL ROLE authenticated;
SELECT pg_temp.eq(pg_temp.flags(), '1 1 0 1 1', 'G5 a bank email counts; a pending statement does not');
RESET ROLE;
UPDATE public.statement_imports SET status = 'applied' WHERE user_id = '00000000-0000-0000-0000-0000000000a7';
SET LOCAL ROLE authenticated;
SELECT pg_temp.eq(pg_temp.flags(), '1 1 1 1 1', 'G6 an applied statement counts: every step done');

-- Someone else's data never shows.
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b7","role":"authenticated"}', true);
SELECT pg_temp.eq(pg_temp.flags(), '0 0 0 0 0', 'G7 another person sees only their own progress');

ROLLBACK;
