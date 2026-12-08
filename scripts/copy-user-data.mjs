#!/usr/bin/env node
/**
 * Copies one person's YBank data from one Supabase database to another, e.g. the owner's
 * account from staging to production at a release (production was emptied on 2026-12-07 and the
 * owner's up-to-date data lives on staging).
 *
 *   node scripts/copy-user-data.mjs export --from <ref> (--email <source email> | --user-id <uuid>) --out <file.json>
 *   node scripts/copy-user-data.mjs import --in <file.json> --to <ref|local> --email <target email> [--apply]
 *
 * export  Reads (read-only) every row the person owns and the reference rows they point to.
 *         The file holds real financial data: keep it OUTSIDE the repo and delete it after use.
 * import  Loads the file for a person who already signed in on the target (so auth made their
 *         user and profile) and has no movements yet. Without --apply it runs everything and
 *         rolls back: a dry run whose checks are the same as the real one. --to local runs it
 *         against the local Supabase database (docker), never a remote one.
 *
 * Rows keep their ids (the target has none of them yet); the person's id, and the ids of
 * reference rows that each project created on its own (banks, system categories, tax rules),
 * are matched by bank code or name, category key and rule code and start date. Balances are copied as they
 * are, with the triggers off for the duration (they would tax the transfers again and move the
 * balances twice), and the import then checks every balance against its history with
 * account_balance_check(): any difference, or any row count that does not match the file,
 * aborts it. Email bodies come along; the raw .eml files stay in the source's Storage, so their
 * storage_path is cleared.
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Tables with the person's rows, in the order they can be inserted (foreign keys).
const TABLES = [
  'accounts',
  'categories',
  'tags',
  'transactions',
  'transaction_items',
  'transaction_tags',
  'inbound_emails',
  'statement_imports',
  'card_statements',
  'account_digit_aliases',
  'beneficiary_aliases',
]
// Owned by the person but not copied: the target makes its own email alias.
const NOT_COPIED = ['ingestion_addresses', 'profiles']
// Profile settings that move with the person (not the id, photo or timestamps).
const PROFILE_COLUMNS = [
  'full_name',
  'currency_preference',
  'primary_account_id',
  'theme_preference',
  'monthly_savings_goal',
  'onboarding_completed',
  'bio',
  'phone',
  'tour_completed',
  'language',
]

function args(argv) {
  const out = { _: [] }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--apply') out.apply = true
    else if (a.startsWith('--')) out[a.slice(2)] = argv[++i]
    else out._.push(a)
  }
  return out
}

/** A dollar-quoted SQL literal whose tag cannot appear inside the text. */
function literal(text) {
  let tag = 'x'
  while (text.includes(`$${tag}$`)) tag += 'x'
  return `$${tag}$${text}$${tag}$`
}

function fail(message) {
  console.error(`copy-user-data: ${message}`)
  process.exit(1)
}

/** Runs SQL on a remote project with the Supabase CLI and returns the rows of its last result. */
function runRemote(ref, sql, { readOnly, write }) {
  const dir = mkdtempSync(join(tmpdir(), 'copy-user-'))
  const file = join(dir, 'q.sql')
  try {
    writeFileSync(file, sql)
    const flags = ['supabase', 'db', 'query', `--remote=${ref}`, '-f', file]
    if (readOnly) flags.push('--read-only')
    if (write) flags.push('--yes')
    const raw = execFileSync('npx', flags, { encoding: 'utf8', maxBuffer: 512 * 1024 * 1024, shell: true })
    return parseCliRows(raw)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

function parseCliRows(raw) {
  const start = raw.indexOf('{')
  for (let end = raw.lastIndexOf('}'); end > start; end = raw.lastIndexOf('}', end - 1)) {
    try {
      const doc = JSON.parse(raw.slice(start, end + 1))
      if (doc.error) fail(doc.error.message ?? JSON.stringify(doc.error))
      if (Array.isArray(doc.rows)) return doc.rows
    } catch {
      // keep shrinking: the CLI may print notices after the JSON
    }
  }
  fail(`unexpected CLI output:\n${raw.slice(0, 2000)}`)
}

/** Runs SQL on the local database (docker) and returns what psql printed. */
function runLocal(sql) {
  const container = process.env.SUPABASE_DB_CONTAINER ?? 'supabase_db_ybank-v2'
  return execFileSync('docker', ['exec', '-i', container, 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-qtA'], {
    input: sql,
    encoding: 'utf8',
    maxBuffer: 512 * 1024 * 1024,
  })
}

function exportSql({ email, userId }) {
  const tableRows = (table, where) =>
    `'${table}', (SELECT coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) FROM public.${table} x WHERE ${where})`
  const own = 'x.user_id = (SELECT id FROM u)'
  const ownTx = 'x.transaction_id IN (SELECT t.id FROM public.transactions t WHERE t.user_id = (SELECT id FROM u))'
  return `
WITH u AS (SELECT id FROM auth.users WHERE ${userId ? `id = ${literal(userId)}::uuid` : `lower(email) = lower(${literal(email)})`})
SELECT jsonb_build_object(
  'format', 1,
  'exported_at', now(),
  'found', (SELECT count(*) FROM u),
  'tables', jsonb_build_object(
    ${tableRows('accounts', own)},
    ${tableRows('categories', own)},
    ${tableRows('tags', own)},
    ${tableRows('transactions', own)},
    ${tableRows('transaction_items', ownTx)},
    ${tableRows('transaction_tags', ownTx)},
    ${tableRows('inbound_emails', own)},
    ${tableRows('statement_imports', own)},
    ${tableRows('card_statements', own)},
    ${tableRows('account_digit_aliases', own)},
    ${tableRows('beneficiary_aliases', own)}
  ),
  'profile', (SELECT to_jsonb(p) FROM public.profiles p WHERE p.id = (SELECT id FROM u)),
  'balances', (SELECT coalesce(jsonb_object_agg(a.id, a.current_balance), '{}'::jsonb) FROM public.accounts a WHERE a.user_id = (SELECT id FROM u)),
  'institutions', (SELECT coalesce(jsonb_object_agg(i.id, jsonb_build_object('bank_code', i.bank_code, 'name', i.name)), '{}'::jsonb) FROM public.institutions i),
  'system_categories', (SELECT coalesce(jsonb_object_agg(c.id, c.key), '{}'::jsonb) FROM public.categories c WHERE c.user_id IS NULL),
  'tax_rules', (SELECT coalesce(jsonb_object_agg(t.id, jsonb_build_object('code', t.code, 'effective_from', t.effective_from)), '{}'::jsonb) FROM public.tax_rules t)
) AS doc`
}

/** The import: one transaction, committed only with --apply. Prints one JSON summary line. */
function importSql(docText, email, apply) {
  const handled = [...TABLES, ...NOT_COPIED].map((t) => `'${t}'`).join(', ')
  const tables = TABLES.map((t) => `'${t}'`).join(', ')
  return `
BEGIN;
CREATE TEMP TABLE _doc ON COMMIT DROP AS SELECT ${literal(docText)}::jsonb AS d;
CREATE TEMP TABLE _summary (s jsonb) ON COMMIT DROP;

-- Inserts the rows of a table from JSON: only the columns both the file and the table have, so a
-- column the target added later keeps its default instead of getting NULL.
CREATE FUNCTION pg_temp.load(p_table text, p_rows jsonb) RETURNS int LANGUAGE plpgsql AS $f$
DECLARE cols text; n int;
BEGIN
  IF jsonb_array_length(p_rows) = 0 THEN RETURN 0; END IF;
  SELECT string_agg(quote_ident(c.column_name), ', ' ORDER BY c.ordinal_position) INTO cols
  FROM information_schema.columns c
  WHERE c.table_schema = 'public' AND c.table_name = p_table AND c.is_generated = 'NEVER'
    AND p_rows->0 ? c.column_name;
  EXECUTE format('INSERT INTO public.%I (%s) SELECT %s FROM jsonb_populate_recordset(NULL::public.%I, $1)', p_table, cols, cols, p_table)
    USING p_rows;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $f$;

DO $do$
DECLARE
  d jsonb := (SELECT d FROM _doc);
  v_user uuid;
  v_table text;
  v_rows jsonb;
  v_n int;
  v_counts jsonb := '{}'::jsonb;
  v_missing text;
  v_bad int;
BEGIN
  IF (d->>'format')::int IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'COPY: unknown file format'; END IF;
  IF (d->>'found')::int <> 1 THEN RAISE EXCEPTION 'COPY: the export did not find the source person'; END IF;

  SELECT id INTO v_user FROM auth.users WHERE lower(email) = lower(${literal(email)});
  IF v_user IS NULL THEN RAISE EXCEPTION 'COPY: the target person has not signed in on this database yet'; END IF;
  IF EXISTS (SELECT 1 FROM public.transactions WHERE user_id = v_user) THEN
    RAISE EXCEPTION 'COPY: the target person already has movements here; refusing to mix data';
  END IF;

  -- A table with people's rows that this script does not know would be left behind silently.
  SELECT string_agg(DISTINCT c.table_name, ', ') INTO v_missing
  FROM information_schema.columns c
  JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name AND t.table_type = 'BASE TABLE'
  WHERE c.table_schema = 'public' AND c.column_name = 'user_id' AND c.table_name NOT IN (${handled});
  IF v_missing IS NOT NULL THEN RAISE EXCEPTION 'COPY: tables with user data this script does not copy: %', v_missing; END IF;

  -- Reference rows each project created by itself: source id -> target id.
  CREATE TEMP TABLE _map (kind text, old_id text, new_id text, PRIMARY KEY (kind, old_id)) ON COMMIT DROP;
  INSERT INTO _map
  SELECT 'institution', s.key, coalesce(
    (SELECT i.id::text FROM public.institutions i WHERE s.value->>'bank_code' IS NOT NULL AND i.bank_code = s.value->>'bank_code'),
    (SELECT min(i.id::text) FROM public.institutions i WHERE s.value->>'bank_code' IS NULL AND i.bank_code IS NULL AND i.name = s.value->>'name'))
  FROM jsonb_each(d->'institutions') s;
  INSERT INTO _map
  SELECT 'category', s.key, (SELECT c.id::text FROM public.categories c WHERE c.user_id IS NULL AND c.key = s.value #>> '{}')
  FROM jsonb_each(d->'system_categories') s;
  INSERT INTO _map
  SELECT 'tax_rule', s.key, (SELECT t.id::text FROM public.tax_rules t WHERE t.code = s.value->>'code' AND t.effective_from = (s.value->>'effective_from')::date)
  FROM jsonb_each(d->'tax_rules') s;

  -- Every reference the person's rows use must exist on the target.
  SELECT string_agg(DISTINCT m.kind || ' ' || m.old_id, ', ') INTO v_missing
  FROM _map m
  WHERE m.new_id IS NULL AND m.old_id IN (
    SELECT r->>'institution_id' FROM jsonb_array_elements(d#>'{tables,accounts}') r
    UNION SELECT r->>'category_id' FROM jsonb_array_elements(d#>'{tables,transactions}') r
    UNION SELECT r->>'category_id' FROM jsonb_array_elements(d#>'{tables,transaction_items}') r
    UNION SELECT r->>'parent_id' FROM jsonb_array_elements(d#>'{tables,categories}') r
    UNION SELECT r->>'tax_rule_id' FROM jsonb_array_elements(d#>'{tables,transaction_items}') r);
  IF v_missing IS NOT NULL THEN RAISE EXCEPTION 'COPY: reference rows missing on the target: %', v_missing; END IF;

  -- Triggers off for the load only (rolled back with the transaction on any error). Foreign keys
  -- are not user triggers: they are still checked.
  FOREACH v_table IN ARRAY ARRAY[${tables}, 'profiles'] LOOP
    EXECUTE format('ALTER TABLE public.%I DISABLE TRIGGER USER', v_table);
  END LOOP;

  -- What signing in created on the target (the default cash account) gives way to the copy.
  DELETE FROM public.tags WHERE user_id = v_user;
  DELETE FROM public.categories WHERE user_id = v_user;
  DELETE FROM public.accounts WHERE user_id = v_user;

  FOREACH v_table IN ARRAY ARRAY[${tables}] LOOP
    SELECT coalesce(jsonb_agg(
      r
      || CASE WHEN r ? 'user_id' THEN jsonb_build_object('user_id', v_user) ELSE '{}'::jsonb END
      || CASE WHEN r->>'institution_id' IS NOT NULL
              THEN jsonb_build_object('institution_id', (SELECT new_id FROM _map WHERE kind = 'institution' AND old_id = r->>'institution_id')) ELSE '{}'::jsonb END
      || CASE WHEN r->>'category_id' IS NOT NULL AND EXISTS (SELECT 1 FROM _map WHERE kind = 'category' AND old_id = r->>'category_id')
              THEN jsonb_build_object('category_id', (SELECT new_id FROM _map WHERE kind = 'category' AND old_id = r->>'category_id')) ELSE '{}'::jsonb END
      || CASE WHEN v_table = 'categories' AND r->>'parent_id' IS NOT NULL AND EXISTS (SELECT 1 FROM _map WHERE kind = 'category' AND old_id = r->>'parent_id')
              THEN jsonb_build_object('parent_id', (SELECT new_id FROM _map WHERE kind = 'category' AND old_id = r->>'parent_id')) ELSE '{}'::jsonb END
      || CASE WHEN r->>'tax_rule_id' IS NOT NULL
              THEN jsonb_build_object('tax_rule_id', (SELECT new_id FROM _map WHERE kind = 'tax_rule' AND old_id = r->>'tax_rule_id')) ELSE '{}'::jsonb END
      || CASE WHEN v_table = 'inbound_emails' THEN jsonb_build_object('storage_path', NULL) ELSE '{}'::jsonb END
    ), '[]'::jsonb) INTO v_rows
    FROM jsonb_array_elements(d->'tables'->v_table) r;

    v_n := pg_temp.load(v_table, v_rows);
    IF v_n <> jsonb_array_length(d->'tables'->v_table) THEN
      RAISE EXCEPTION 'COPY: % loaded % of % rows', v_table, v_n, jsonb_array_length(d->'tables'->v_table);
    END IF;
    v_counts := v_counts || jsonb_build_object(v_table, v_n);
  END LOOP;

  IF d->'profile' IS NOT NULL AND d->'profile' <> 'null'::jsonb THEN
    UPDATE public.profiles p SET ${PROFILE_COLUMNS.map((c) => `${c} = s.${c}`).join(', ')}
    FROM jsonb_populate_record(NULL::public.profiles, d->'profile') s
    WHERE p.id = v_user;
  END IF;

  FOREACH v_table IN ARRAY ARRAY[${tables}, 'profiles'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE TRIGGER USER', v_table);
  END LOOP;

  -- Same balances as the source, and each one still matches its own history.
  SELECT count(*) INTO v_bad FROM jsonb_each_text(d->'balances') b
  LEFT JOIN public.accounts a ON a.id::text = b.key
  WHERE a.id IS NULL OR a.user_id <> v_user OR a.current_balance <> b.value::numeric;
  IF v_bad > 0 THEN RAISE EXCEPTION 'COPY: % balances differ from the source', v_bad; END IF;
  SELECT count(*) INTO v_bad FROM public.account_balance_check() c
  WHERE c.account_id IN (SELECT id FROM public.accounts WHERE user_id = v_user) AND c.difference <> 0;
  IF v_bad > 0 THEN RAISE EXCEPTION 'COPY: % accounts do not match their history (account_balance_check)', v_bad; END IF;

  INSERT INTO _summary VALUES (jsonb_build_object(
    'mode', ${apply ? "'applied'" : "'dry run (rolled back)'"},
    'rows', v_counts,
    'accounts', (SELECT count(*) FROM public.accounts WHERE user_id = v_user),
    'balance_check_differences', 0));
END $do$;

SELECT s::text AS summary FROM _summary;
${apply ? 'COMMIT;' : 'ROLLBACK;'}
`
}

const opts = args(process.argv.slice(2))
const command = opts._[0]

if (command === 'export') {
  if (!opts.from || !(opts.email || opts['user-id']) || !opts.out) fail('export needs --from <ref> (--email <email> | --user-id <uuid>) --out <file>')
  const rows = runRemote(opts.from, exportSql({ email: opts.email, userId: opts['user-id'] }), { readOnly: true })
  const doc = rows[0]?.doc
  if (!doc || doc.found !== 1) fail('no person with that email on the source')
  writeFileSync(opts.out, JSON.stringify(doc))
  const counts = Object.fromEntries(Object.entries(doc.tables).map(([t, r]) => [t, r.length]))
  console.log(JSON.stringify({ exported: opts.out, rows: counts }, null, 2))
} else if (command === 'import') {
  if (!opts.in || !opts.to || !opts.email) fail('import needs --in <file> --to <ref|local> --email <email> [--apply]')
  const sql = importSql(readFileSync(opts.in, 'utf8'), opts.email, Boolean(opts.apply))
  if (opts.to === 'local') {
    const out = runLocal(sql).trim().split('\n').filter((l) => l.startsWith('{'))
    console.log(out.length ? JSON.stringify(JSON.parse(out.at(-1)), null, 2) : 'no summary printed')
  } else {
    const rows = runRemote(opts.to, sql, { write: true })
    console.log(rows.length ? JSON.stringify(JSON.parse(rows[0].summary), null, 2) : 'no summary printed')
  }
} else {
  fail('usage: export --from <ref> --email <email> --out <file> | import --in <file> --to <ref|local> --email <email> [--apply]')
}
