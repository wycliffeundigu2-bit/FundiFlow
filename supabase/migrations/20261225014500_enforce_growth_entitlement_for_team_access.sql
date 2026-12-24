
create or replace function private.has_business_permission(p_business_id uuid, p_permission text)
returns boolean
language plpgsql
stable
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_role text;
  v_overrides jsonb;
  v_plan text;
  v_status text;
  v_lifetime boolean;
  v_period_end timestamptz;
  v_default boolean := false;
begin
  v_role := private.current_business_role(p_business_id);
  if v_role is null then return false; end if;
  if v_role = 'owner' then return true; end if;

  select s.plan, s.status, s.is_lifetime, s.current_period_end
    into v_plan, v_status, v_lifetime, v_period_end
  from public.business_subscriptions s
  where s.business_id = p_business_id
  limit 1;

  if v_status is distinct from 'active'
     or v_plan not in ('Growth','Business')
     or (coalesce(v_lifetime,false) = false and (v_period_end is null or v_period_end <= now())) then
    return false;
  end if;

  if v_role = 'admin' then return true; end if;

  select bm.permissions into v_overrides
  from public.business_members bm
  where bm.business_id = p_business_id
    and bm.user_id = auth.uid()
    and bm.status = 'active'
  limit 1;

  if coalesce(v_overrides,'{}'::jsonb) ? p_permission then
    return coalesce((v_overrides ->> p_permission)::boolean, false);
  end if;

  v_default := case v_role
    when 'manager' then p_permission in (
      'customers.read','customers.write','quotations.read','quotations.write',
      'invoices.read','invoices.write','projects.read','projects.write',
      'projects.assign','expenses.read','expenses.write','reports.read',
      'collaboration.read','collaboration.write'
    )
    when 'technician' then p_permission in (
      'projects.read','collaboration.read','collaboration.write'
    )
    when 'viewer' then p_permission in (
      'customers.read','quotations.read','invoices.read','projects.read',
      'expenses.read','reports.read','collaboration.read'
    )
    else false
  end;
  return v_default;
end;
$$;
