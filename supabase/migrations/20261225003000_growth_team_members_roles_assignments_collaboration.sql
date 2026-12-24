create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

create table if not exists public.business_members (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  email text not null,
  full_name text,
  role text not null default 'technician' check (role in ('admin','manager','technician','viewer')),
  status text not null default 'invited' check (status in ('invited','active','removed')),
  permissions jsonb not null default '{}'::jsonb,
  invited_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists business_members_email_unique on public.business_members (business_id, lower(email)) where status <> 'removed';
create unique index if not exists business_members_user_unique on public.business_members (business_id, user_id) where user_id is not null and status <> 'removed';
create index if not exists business_members_user_lookup on public.business_members (user_id, status);

create table if not exists public.project_assignments (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  member_id uuid not null references public.business_members(id) on delete cascade,
  assigned_by uuid references auth.users(id) on delete set null,
  notes text,
  created_at timestamptz not null default now(),
  unique(project_id, member_id)
);
create index if not exists project_assignments_member_lookup on public.project_assignments (member_id, project_id);

create table if not exists public.project_comments (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  author_user_id uuid not null references auth.users(id) on delete cascade,
  message text not null check (char_length(trim(message)) between 1 and 3000),
  created_at timestamptz not null default now()
);
create index if not exists project_comments_project_created on public.project_comments (project_id, created_at desc);

create or replace function private.current_business_role(p_business_id uuid)
returns text language sql stable security definer
set search_path = pg_catalog, public, private
as $$
  select case
    when exists (select 1 from public.businesses b where b.id=p_business_id and b.owner_id=auth.uid()) then 'owner'
    else (select bm.role from public.business_members bm where bm.business_id=p_business_id and bm.user_id=auth.uid() and bm.status='active' limit 1)
  end;
$$;

create or replace function private.has_business_permission(p_business_id uuid, p_permission text)
returns boolean language plpgsql stable security definer
set search_path = pg_catalog, public, private
as $$
declare v_role text; v_overrides jsonb; v_default boolean := false;
begin
  v_role := private.current_business_role(p_business_id);
  if v_role is null then return false; end if;
  if v_role in ('owner','admin') then return true; end if;
  select bm.permissions into v_overrides from public.business_members bm
  where bm.business_id=p_business_id and bm.user_id=auth.uid() and bm.status='active' limit 1;
  if v_overrides ? p_permission then return coalesce((v_overrides ->> p_permission)::boolean,false); end if;
  v_default := case v_role
    when 'manager' then p_permission in ('customers.read','customers.write','quotations.read','quotations.write','invoices.read','invoices.write','projects.read','projects.write','projects.assign','expenses.read','expenses.write','reports.read','collaboration.read','collaboration.write')
    when 'technician' then p_permission in ('projects.read','collaboration.read','collaboration.write')
    when 'viewer' then p_permission in ('customers.read','quotations.read','invoices.read','projects.read','expenses.read','reports.read','collaboration.read')
    else false end;
  return v_default;
end;
$$;
revoke all on function private.current_business_role(uuid) from public;
revoke all on function private.has_business_permission(uuid,text) from public;
grant execute on function private.current_business_role(uuid) to authenticated;
grant execute on function private.has_business_permission(uuid,text) to authenticated;

alter table public.business_members enable row level security;
alter table public.project_assignments enable row level security;
alter table public.project_comments enable row level security;

drop policy if exists "Business owners and admins view team members" on public.business_members;
drop policy if exists "Business owners and admins manage team members" on public.business_members;
create policy "Business owners and admins view team members" on public.business_members for select to authenticated
using (private.current_business_role(business_id) in ('owner','admin') or user_id=(select auth.uid()));
create policy "Business owners and admins manage team members" on public.business_members for all to authenticated
using (private.current_business_role(business_id) in ('owner','admin'))
with check (private.current_business_role(business_id) in ('owner','admin'));

drop policy if exists "Team members view project assignments" on public.project_assignments;
drop policy if exists "Managers manage project assignments" on public.project_assignments;
create policy "Team members view project assignments" on public.project_assignments for select to authenticated
using (private.has_business_permission(business_id,'projects.read') and (
  private.current_business_role(business_id) in ('owner','admin','manager')
  or exists (select 1 from public.business_members bm where bm.id=member_id and bm.user_id=(select auth.uid()) and bm.status='active')
));
create policy "Managers manage project assignments" on public.project_assignments for all to authenticated
using (private.has_business_permission(business_id,'projects.assign'))
with check (private.has_business_permission(business_id,'projects.assign')
  and exists (select 1 from public.projects p where p.id=project_id and p.business_id=project_assignments.business_id)
  and exists (select 1 from public.business_members bm where bm.id=member_id and bm.business_id=project_assignments.business_id and bm.status='active'));

drop policy if exists "Team members view project comments" on public.project_comments;
drop policy if exists "Team members add project comments" on public.project_comments;
create policy "Team members view project comments" on public.project_comments for select to authenticated
using (private.has_business_permission(business_id,'collaboration.read') and (
  private.current_business_role(business_id) in ('owner','admin','manager')
  or exists (select 1 from public.project_assignments pa join public.business_members bm on bm.id=pa.member_id
    where pa.project_id=project_comments.project_id and bm.user_id=(select auth.uid()) and bm.status='active')
));
create policy "Team members add project comments" on public.project_comments for insert to authenticated
with check (author_user_id=(select auth.uid()) and private.has_business_permission(business_id,'collaboration.write')
  and exists (select 1 from public.projects p where p.id=project_id and p.business_id=project_comments.business_id)
  and (private.current_business_role(business_id) in ('owner','admin','manager')
    or exists (select 1 from public.project_assignments pa join public.business_members bm on bm.id=pa.member_id
      where pa.project_id=project_comments.project_id and bm.user_id=(select auth.uid()) and bm.status='active')));

drop policy if exists "Owners manage their businesses" on public.businesses;
create policy "Owners manage their businesses" on public.businesses for all to authenticated
using (owner_id=(select auth.uid())) with check (owner_id=(select auth.uid()));
drop policy if exists "Team members can view their business" on public.businesses;
create policy "Team members can view their business" on public.businesses for select to authenticated
using (private.current_business_role(id) is not null);

drop policy if exists "Owners can view their subscription" on public.business_subscriptions;
create policy "Owners can view their subscription" on public.business_subscriptions for select to authenticated
using (exists (select 1 from public.businesses b where b.id=business_subscriptions.business_id and b.owner_id=(select auth.uid())));

do $$
declare t text; pol record;
begin
  foreach t in array array['customers','quotations','invoices','projects','expenses'] loop
    for pol in select policyname from pg_policies where schemaname='public' and tablename=t loop
      execute format('drop policy %I on public.%I',pol.policyname,t);
    end loop;
    execute format('create policy %I on public.%I for select to authenticated using (private.has_business_permission(business_id,%L))',t||'_team_read',t,t||'.read');
    execute format('create policy %I on public.%I for insert to authenticated with check (private.has_business_permission(business_id,%L))',t||'_team_insert',t,t||'.write');
    if t='quotations' then
      execute 'create policy quotations_team_update on public.quotations for update to authenticated using (status=''Draft'' and private.has_business_permission(business_id,''quotations.write'')) with check (status in (''Draft'',''Sent'') and private.has_business_permission(business_id,''quotations.write''))';
      execute 'create policy quotations_team_delete on public.quotations for delete to authenticated using (status=''Draft'' and private.has_business_permission(business_id,''quotations.write''))';
    else
      execute format('create policy %I on public.%I for update to authenticated using (private.has_business_permission(business_id,%L)) with check (private.has_business_permission(business_id,%L))',t||'_team_update',t,t||'.write',t||'.write');
      execute format('create policy %I on public.%I for delete to authenticated using (private.has_business_permission(business_id,%L))',t||'_team_delete',t,t||'.write');
    end if;
  end loop;
end $$;

drop policy if exists "Owners manage their invoice payments" on public.payments;
create policy "Team invoice payment access" on public.payments for all to authenticated
using (exists (select 1 from public.invoices i where i.id=payments.invoice_id and private.has_business_permission(i.business_id,'invoices.write')))
with check (exists (select 1 from public.invoices i where i.id=payments.invoice_id and private.has_business_permission(i.business_id,'invoices.write')));

drop policy if exists "Owners view quotation items" on public.quotation_items;
drop policy if exists "Owners add items to draft quotations" on public.quotation_items;
drop policy if exists "Owners edit items on draft quotations" on public.quotation_items;
drop policy if exists "Owners delete items on draft quotations" on public.quotation_items;
create policy "Team view quotation items" on public.quotation_items for select to authenticated
using (exists (select 1 from public.quotations q where q.id=quotation_items.quotation_id and private.has_business_permission(q.business_id,'quotations.read')));
create policy "Team add draft quotation items" on public.quotation_items for insert to authenticated
with check (exists (select 1 from public.quotations q where q.id=quotation_items.quotation_id and q.status='Draft' and private.has_business_permission(q.business_id,'quotations.write')));
create policy "Team edit draft quotation items" on public.quotation_items for update to authenticated
using (exists (select 1 from public.quotations q where q.id=quotation_items.quotation_id and q.status='Draft' and private.has_business_permission(q.business_id,'quotations.write')))
with check (exists (select 1 from public.quotations q where q.id=quotation_items.quotation_id and q.status='Draft' and private.has_business_permission(q.business_id,'quotations.write')));
create policy "Team delete draft quotation items" on public.quotation_items for delete to authenticated
using (exists (select 1 from public.quotations q where q.id=quotation_items.quotation_id and q.status='Draft' and private.has_business_permission(q.business_id,'quotations.write')));

grant select,insert,update,delete on public.business_members to authenticated;
grant select,insert,update,delete on public.project_assignments to authenticated;
grant select,insert on public.project_comments to authenticated;
