-- Bank logos are served by the app (public/logos/banks/*.webp), no longer from the production Storage
-- bucket. Every card, in every environment (prod, staging, Vercel previews, each E2E run in CI
-- and locally), downloaded the full PNGs (up to 136 KB each, shown 20 px tall) from the prod
-- project, which used up the free plan's "Cached Egress" (owner, 2026-12-07).
--
-- Matches on the file name, so it works in every project whatever the host or the row ids.
-- Only institutions.logo_url changes: no balances, no triggers on money.

update public.institutions i
set logo_url = '/logos/banks/' || m.new_name || '.webp'
from (values
  ('alcanza.png',         'alcanza'),
  ('IconAln.png',         'la-nacional'),
  ('IconApap.png',        'apap'),
  ('IconBhd.png',         'bhd'),
  ('lafiseWhite.png',     'lafise'),
  ('IconPopular.png',     'popular'),
  ('Promerica.png',       'promerica'),
  ('Santa_Cruz.png',      'santa-cruz'),
  ('Banesco.png',         'banesco'),
  ('IconBanreservas.png', 'banreservas'),
  ('Cash.png',            'cash'),
  ('IconJMMB.png',        'jmmb'),
  ('paypal.png',          'paypal'),
  ('IconQik.png',         'qik'),
  ('image.png',           'scotiabank')
) as m(old_file, new_name)
where i.logo_url like '%/storage/v1/object/public/static/logos/' || m.old_file;
