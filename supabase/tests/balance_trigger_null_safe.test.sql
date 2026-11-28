-- Regression for the 2026-11-28 production incident: a backfill UPDATE over transactions left a
-- balance NULL through legacy transfers without target_amount. Run against a LOCAL database only:
--   docker exec -i supabase_db_ybank-v2 psql -U postgres -v ON_ERROR_STOP=1 < supabase/tests/balance_trigger_null_safe.test.sql
-- Everything runs inside a transaction that is rolled back.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000a1', 'a@test.local');
INSERT INTO public.accounts (id, user_id, name, type, currency, credit_limit, initial_balance, current_balance) VALUES
  ('9a000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a1', 'Main', 'checking', 'DOP', NULL, 50000, 50000),
  ('9a000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000a1', 'Card', 'credit_card', 'DOP', 30000, -20000, -20000);

-- Two card payments, then made "legacy" (n8n era): target_amount removed without the triggers.
INSERT INTO public.transactions (id, user_id, account_id, transfer_to_account_id, type, amount, target_amount, description, date) VALUES
  ('9b000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a1', '9a000000-0000-0000-0000-000000000001', '9a000000-0000-0000-0000-000000000002', 'payment', 1000, 1000, 'pago 1', '2026-03-01'),
  ('9b000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000a1', '9a000000-0000-0000-0000-000000000001', '9a000000-0000-0000-0000-000000000002', 'payment', 500, 500, 'pago 2', '2026-04-01');
ALTER TABLE public.transactions DISABLE TRIGGER USER;
UPDATE public.transactions SET target_amount = NULL WHERE id IN ('9b000000-0000-0000-0000-000000000001', '9b000000-0000-0000-0000-000000000002');
ALTER TABLE public.transactions ENABLE TRIGGER USER;

CREATE TEMP TABLE before AS SELECT id, current_balance FROM public.accounts WHERE user_id = '00000000-0000-0000-0000-0000000000a1';

-- What the 2.1 backfill did: touch every row.
UPDATE public.transactions SET updated_at = now() WHERE user_id = '00000000-0000-0000-0000-0000000000a1';

SELECT pg_temp.eq((SELECT count(*) FROM public.accounts WHERE current_balance IS NULL), 0::bigint, 'a backfill UPDATE never leaves a balance NULL');
SELECT pg_temp.eq((SELECT count(*) FROM public.accounts a JOIN before b USING (id) WHERE a.current_balance IS DISTINCT FROM b.current_balance), 0::bigint,
                  'a backfill UPDATE leaves every balance exactly as it was');

-- Undo + re-apply use the same fallback as account_balance_check(): editing or deleting a legacy
-- row moves the balance and the history by the same amount.
CREATE TEMP TABLE diff_before AS SELECT account_id, difference FROM public.account_balance_check() WHERE account_id = '9a000000-0000-0000-0000-000000000002';
DELETE FROM public.transactions WHERE id = '9b000000-0000-0000-0000-000000000002';
SELECT pg_temp.eq((SELECT difference FROM public.account_balance_check() WHERE account_id = '9a000000-0000-0000-0000-000000000002'),
                  (SELECT difference FROM diff_before), 'deleting a legacy transfer keeps balance and history in step');

-- The migration's own backfill (target_amount = amount) is neutral too.
CREATE TEMP TABLE before2 AS SELECT id, current_balance FROM public.accounts WHERE user_id = '00000000-0000-0000-0000-0000000000a1';
UPDATE public.transactions SET target_amount = amount WHERE transfer_to_account_id IS NOT NULL AND target_amount IS NULL AND type IN ('transfer', 'payment');
SELECT pg_temp.eq((SELECT count(*) FROM public.accounts a JOIN before2 b USING (id) WHERE a.current_balance IS DISTINCT FROM b.current_balance), 0::bigint,
                  'filling target_amount on legacy rows changes no balance');
SELECT pg_temp.eq((SELECT count(*) FROM public.transactions WHERE transfer_to_account_id IS NOT NULL AND target_amount IS NULL), 0::bigint, 'no transfer left without target_amount');

ROLLBACK;
