
create or replace function private.has_project_access(p_business_id uuid, p_project_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_role text;
begin
  v_role := private.current_business_role(p_business_id);
  if v_role in ('owner','admin','manager','viewer') then return true; end if;
  if v_role <> 'technician' then return false; end if;
  return exists (
    select 1
    from public.project_assignments pa
    join public.business_members bm on bm.id = pa.member_id
    where pa.business_id = p_business_id
      and pa.project_id = p_project_id
      and bm.user_id = auth.uid()
      and bm.status = 'active'
  );
end;
$$;
revoke all on function private.has_project_access(uuid,uuid) from public;
grant execute on function private.has_project_access(uuid,uuid) to authenticated;

drop policy if exists projects_team_read on public.projects;
create policy projects_team_read
on public.projects for select to authenticated
using (
  private.has_business_permission(business_id,'projects.read')
  and private.has_project_access(business_id,id)
);

drop policy if exists "Team invoice payment access" on public.payments;
create policy "Team view invoice payments"
on public.payments for select to authenticated
using (
  exists (
    select 1 from public.invoices i
    where i.id = payments.invoice_id
      and private.has_business_permission(i.business_id,'invoices.read')
  )
);
create policy "Team add invoice payments"
on public.payments for insert to authenticated
with check (
  exists (
    select 1 from public.invoices i
    where i.id = payments.invoice_id
      and private.has_business_permission(i.business_id,'invoices.write')
  )
);
create policy "Team update invoice payments"
on public.payments for update to authenticated
using (
  exists (
    select 1 from public.invoices i
    where i.id = payments.invoice_id
      and private.has_business_permission(i.business_id,'invoices.write')
  )
)
with check (
  exists (
    select 1 from public.invoices i
    where i.id = payments.invoice_id
      and private.has_business_permission(i.business_id,'invoices.write')
  )
);
create policy "Team delete invoice payments"
on public.payments for delete to authenticated
using (
  exists (
    select 1 from public.invoices i
    where i.id = payments.invoice_id
      and private.has_business_permission(i.business_id,'invoices.write')
  )
);
