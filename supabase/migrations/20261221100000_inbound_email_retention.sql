-- Keep less of each bank email (owner's decision, 2026-12-21: people ask whether the admin can
-- read their data; storing less is part of the answer).
--
-- 1. body_text of a resolved email is cleared at once (decision of 2026-12-04). Emails resolved
--    before that rule, or by a path it missed, still carry it: cleared here, once.
-- 2. Ninety days after an email is resolved (recorded, ignored or dismissed), what came from it is
--    cleared too: subject, sender, the parsed event, the reader's trace, the text's parameters,
--    the undo data and the Gmail link. What stays is what the app needs and says nothing about
--    the person: id, owner, dedupe key (so the same email is never taken twice), status, bank,
--    template, parser version, dates, the movement it made and the technical reason.
--    The movement keeps its own description: that is the person's record, not the email's.
--
-- Ninety days leave time to review a recent movement against its email. Duplicate detection only
-- compares notices a few days apart (ingest_lookalikes, ingest_is_identical_notice); the one that
-- has no date window (ingest_find_notice, a bank resending a notice) stops seeing notices older
-- than that, and no bank resends a notice months later.
-- storage_path is left alone: process-emails deletes the raw .eml and clears it.

ALTER TABLE public.inbound_emails ADD COLUMN purged_at timestamptz;
COMMENT ON COLUMN public.inbound_emails.purged_at IS
  'When what came from the email was cleared, 90 days after it was resolved (purge_resolved_inbound_emails).';

UPDATE public.inbound_emails
SET body_text = NULL
WHERE body_text IS NOT NULL
  AND status NOT IN ('queued', 'needs_review', 'unknown_template', 'failed');

CREATE FUNCTION public.purge_resolved_inbound_emails(p_keep interval DEFAULT interval '90 days')
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_count integer;
BEGIN
  IF p_keep IS NULL OR p_keep < interval '1 day' THEN
    PERFORM public.app_error('ybank.invalid_retention', 'El plazo de retención debe ser de al menos un día', '{}'::jsonb, 'check_violation');
  END IF;
  UPDATE public.inbound_emails e
  SET subject = '',
      from_address = NULL,
      event = NULL,
      trace = NULL,
      reason_params = NULL,
      last_error = NULL,
      link_undo = NULL,
      confirmation_url = NULL,
      confidence = NULL,
      body_text = NULL,
      purged_at = now()
  WHERE e.purged_at IS NULL
    AND e.status IN ('recorded', 'ignored', 'dismissed')
    AND coalesce(e.processed_at, e.received_at) < now() - p_keep;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END $$;
REVOKE ALL ON FUNCTION public.purge_resolved_inbound_emails(interval) FROM PUBLIC, anon, authenticated, service_role;

SELECT cron.schedule('inbound-email-retention', '20 9 * * *', 'SELECT public.purge_resolved_inbound_emails()');
