-- Adapter codes for the two new ingestion banks (doc 06 §4): with them the pipeline can choose
-- the user's account by bank when an email has no digits (Popular's "Código Cash" withdrawal) and
-- recognise "<name> banreservas" / "<name> popular" beneficiary nicknames (§5.6).
-- Reference data with the same names in every environment (seed.sql). Not a balance table.
UPDATE public.institutions i SET bank_code = v.code
FROM (VALUES
  ('Banreservas', 'banreservas'),
  ('Banco Popular', 'popular')
) AS v (name, code)
WHERE i.name = v.name AND i.bank_code IS NULL;
