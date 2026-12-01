-- Allow excluding an account (e.g. an investment or earmarked savings) from the
-- home net worth / capital total while keeping it active for movements and filters.
ALTER TABLE public.accounts
  ADD COLUMN IF NOT EXISTS include_in_net_worth boolean NOT NULL DEFAULT true;
