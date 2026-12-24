-- Enforce Growth/Business entitlements for team and collaboration data at the database layer.
-- Edge Functions also check the plan, but direct Data API access must not bypass those checks.

CREATE OR REPLACE FUNCTION private.has_business_permission(p_business_id uuid, p_permission text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'private'
AS $function$
DECLARE
  v_role text;
  v_overrides jsonb;
  v_plan text;
  v_status text;
  v_lifetime boolean;
  v_period_end timestamptz;
  v_default boolean := false;
  v_team_permission boolean := p_permission IN (
    'projects.assign',
    'collaboration.read',
    'collaboration.write'
  );
BEGIN
  v_role := private.current_business_role(p_business_id);
  IF v_role IS NULL THEN RETURN false; END IF;

  IF v_team_permission THEN
    SELECT s.plan, s.status, s.is_lifetime, s.current_period_end
      INTO v_plan, v_status, v_lifetime, v_period_end
    FROM public.business_subscriptions s
    WHERE s.business_id = p_business_id
    LIMIT 1;

    IF NOT (
      coalesce(v_lifetime, false)
      OR (
        v_plan IN ('Growth', 'Business')
        AND lower(coalesce(v_status, '')) IN ('active', 'trialing')
        AND (v_period_end IS NULL OR v_period_end > now())
      )
    ) THEN
      RETURN false;
    END IF;
  END IF;

  IF v_role = 'owner' THEN RETURN true; END IF;

  IF NOT v_team_permission THEN
    SELECT s.plan, s.status, s.is_lifetime, s.current_period_end
      INTO v_plan, v_status, v_lifetime, v_period_end
    FROM public.business_subscriptions s
    WHERE s.business_id = p_business_id
    LIMIT 1;
    IF v_status IS DISTINCT FROM 'active'
       OR v_plan NOT IN ('Growth', 'Business')
       OR (coalesce(v_lifetime, false) = false AND (v_period_end IS NULL OR v_period_end <= now())) THEN
      RETURN false;
    END IF;
  END IF;

  IF v_role = 'admin' THEN RETURN true; END IF;

  SELECT bm.permissions INTO v_overrides
  FROM public.business_members bm
  WHERE bm.business_id = p_business_id
    AND bm.user_id = auth.uid()
    AND bm.status = 'active'
  LIMIT 1;

  IF coalesce(v_overrides, '{}'::jsonb) ? p_permission THEN
    RETURN coalesce((v_overrides ->> p_permission)::boolean, false);
  END IF;

  v_default := CASE v_role
    WHEN 'manager' THEN p_permission IN (
      'customers.read','customers.write','quotations.read','quotations.write',
      'invoices.read','invoices.write','projects.read','projects.write',
      'projects.assign','expenses.read','expenses.write','reports.read',
      'collaboration.read','collaboration.write'
    )
    WHEN 'technician' THEN p_permission IN (
      'projects.read','collaboration.read','collaboration.write'
    )
    WHEN 'viewer' THEN p_permission IN (
      'customers.read','quotations.read','invoices.read','projects.read',
      'expenses.read','reports.read','collaboration.read'
    )
    ELSE false
  END;
  RETURN v_default;
END;
$function$;

-- Owners/admins can manage team member rows only while the Growth/Business
-- entitlement is active. A member may still read their own invitation/status.
DROP POLICY IF EXISTS "Business owners and admins view team members" ON public.business_members;
CREATE POLICY "Business owners and admins view team members"
ON public.business_members FOR SELECT TO authenticated
USING (
  user_id = (SELECT auth.uid())
  OR (
    private.current_business_role(business_id) IN ('owner','admin')
    AND EXISTS (
      SELECT 1 FROM public.business_subscriptions s
      WHERE s.business_id = business_members.business_id
        AND (
          s.is_lifetime = true
          OR (
            s.plan IN ('Growth','Business')
            AND lower(s.status) IN ('active','trialing')
            AND (s.current_period_end IS NULL OR s.current_period_end > now())
          )
        )
    )
  )
);

DROP POLICY IF EXISTS "Owners and admins add team members" ON public.business_members;
CREATE POLICY "Owners and admins add team members"
ON public.business_members FOR INSERT TO authenticated
WITH CHECK (
  private.current_business_role(business_id) IN ('owner','admin')
  AND EXISTS (
    SELECT 1 FROM public.business_subscriptions s
    WHERE s.business_id = business_members.business_id
      AND (
        s.is_lifetime = true
        OR (
          s.plan IN ('Growth','Business')
          AND lower(s.status) IN ('active','trialing')
          AND (s.current_period_end IS NULL OR s.current_period_end > now())
        )
      )
  )
);

DROP POLICY IF EXISTS "Owners and admins update team members" ON public.business_members;
CREATE POLICY "Owners and admins update team members"
ON public.business_members FOR UPDATE TO authenticated
USING (
  private.current_business_role(business_id) IN ('owner','admin')
  AND EXISTS (
    SELECT 1 FROM public.business_subscriptions s
    WHERE s.business_id = business_members.business_id
      AND (
        s.is_lifetime = true
        OR (
          s.plan IN ('Growth','Business')
          AND lower(s.status) IN ('active','trialing')
          AND (s.current_period_end IS NULL OR s.current_period_end > now())
        )
      )
  )
)
WITH CHECK (
  private.current_business_role(business_id) IN ('owner','admin')
  AND EXISTS (
    SELECT 1 FROM public.business_subscriptions s
    WHERE s.business_id = business_members.business_id
      AND (
        s.is_lifetime = true
        OR (
          s.plan IN ('Growth','Business')
          AND lower(s.status) IN ('active','trialing')
          AND (s.current_period_end IS NULL OR s.current_period_end > now())
        )
      )
  )
);

DROP POLICY IF EXISTS "Owners and admins delete team members" ON public.business_members;
CREATE POLICY "Owners and admins delete team members"
ON public.business_members FOR DELETE TO authenticated
USING (
  private.current_business_role(business_id) IN ('owner','admin')
  AND EXISTS (
    SELECT 1 FROM public.business_subscriptions s
    WHERE s.business_id = business_members.business_id
      AND (
        s.is_lifetime = true
        OR (
          s.plan IN ('Growth','Business')
          AND lower(s.status) IN ('active','trialing')
          AND (s.current_period_end IS NULL OR s.current_period_end > now())
        )
      )
  )
);
