-- FundiFlow Free-plan entitlement inspection (READ ONLY)
-- Run this in Supabase Dashboard > SQL Editor.
-- It does not modify tables, functions, triggers, or customer data.

-- 1) Existing quota-related trigger definitions on the four limited record tables.
select
  n.nspname as schema_name,
  c.relname as table_name,
  t.tgname as trigger_name,
  pg_get_triggerdef(t.oid, true) as trigger_definition,
  p.proname as function_name,
  pg_get_functiondef(p.oid) as function_definition
from pg_trigger t
join pg_class c on c.oid = t.tgrelid
join pg_namespace n on n.oid = c.relnamespace
join pg_proc p on p.oid = t.tgfoid
where not t.tgisinternal
  and n.nspname = 'public'
  and c.relname in ('customers', 'quotations', 'invoices', 'projects')
order by c.relname, t.tgname;

-- 2) Functions containing the existing limit sentinel or unlock logic.
select
  n.nspname as schema_name,
  p.proname as function_name,
  pg_get_functiondef(p.oid) as function_definition
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and (
    p.prosrc ilike '%FREE_LIMIT_REACHED%'
    or p.prosrc ilike '%feature_usage_unlocks%'
    or p.proname ilike '%limit%'
    or p.proname ilike '%usage%'
  )
order by p.proname;

-- 3) Relevant table columns and defaults, so the follow-up migration matches
-- the live database rather than assuming a schema that may have changed.
select
  table_name,
  column_name,
  data_type,
  is_nullable,
  column_default
from information_schema.columns
where table_schema = 'public'
  and table_name in (
    'businesses',
    'business_subscriptions',
    'feature_usage_unlocks',
    'feature_unlock_payment_submissions',
    'customers',
    'quotations',
    'invoices',
    'projects'
  )
order by table_name, ordinal_position;

-- 4) Current trigger/function counts for a quick completeness check.
select
  c.relname as table_name,
  count(t.oid) filter (where not t.tgisinternal) as user_trigger_count
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
left join pg_trigger t on t.tgrelid = c.oid
where n.nspname = 'public'
  and c.relname in ('customers', 'quotations', 'invoices', 'projects')
group by c.relname
order by c.relname;
