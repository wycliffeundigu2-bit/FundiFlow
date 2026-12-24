-- Founder-only subscription overrides and platform invoice reporting.
-- Manual plan changes are atomic with their audit record. Lifetime entitlements are protected.

CREATE OR REPLACE FUNCTION public.admin_set_business_plan(
  p_business_id uuid,
  p_plan text,
  p_reason text,
  p_admin_user_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_existing public.business_subscriptions%ROWTYPE;
  v_now timestamptz := now();
  v_end timestamptz;
  v_old_plan text;
  v_business_name text;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.platform_admins WHERE user_id = p_admin_user_id
  ) THEN
    RAISE EXCEPTION 'Administrator authorization failed.';
  END IF;

  IF p_plan NOT IN ('Free', 'Starter', 'Growth', 'Business') THEN
    RAISE EXCEPTION 'Choose a valid FundiFlow plan.';
  END IF;

  IF NULLIF(trim(p_reason), '') IS NULL OR length(trim(p_reason)) < 5 THEN
    RAISE EXCEPTION 'A reason of at least 5 characters is required.';
  END IF;

  SELECT business_name INTO v_business_name
  FROM public.businesses WHERE id = p_business_id FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Business account not found.';
  END IF;

  SELECT * INTO v_existing
  FROM public.business_subscriptions
  WHERE business_id = p_business_id
  FOR UPDATE;

  IF FOUND THEN
    v_old_plan := v_existing.plan;
    IF COALESCE(v_existing.is_lifetime, false) THEN
      RAISE EXCEPTION 'Lifetime entitlements cannot be changed through manual monthly plan administration.';
    END IF;
  ELSE
    v_old_plan := 'None';
  END IF;

  IF p_plan = 'Free' THEN
    v_end := NULL;
  ELSE
    v_end := v_now + interval '1 month';
  END IF;

  INSERT INTO public.business_subscriptions (
    business_id, plan, status, current_period_start, current_period_end,
    is_lifetime, entitlement_source, created_at, updated_at
  )
  VALUES (
    p_business_id, p_plan, 'active',
    CASE WHEN p_plan = 'Free' THEN NULL ELSE v_now END,
    v_end, false, 'admin_override', v_now, v_now
  )
  ON CONFLICT (business_id) DO UPDATE SET
    plan = EXCLUDED.plan,
    status = 'active',
    current_period_start = EXCLUDED.current_period_start,
    current_period_end = EXCLUDED.current_period_end,
    is_lifetime = false,
    entitlement_source = 'admin_override',
    updated_at = v_now;

  INSERT INTO public.platform_admin_audit_log (
    admin_user_id, business_id, action, reason, details
  )
  VALUES (
    p_admin_user_id, p_business_id, 'manual_subscription_plan_change',
    trim(p_reason),
    jsonb_build_object(
      'business_name', v_business_name,
      'old_plan', v_old_plan,
      'new_plan', p_plan,
      'period_end', v_end
    )
  );

  RETURN jsonb_build_object(
    'success', true,
    'business_name', v_business_name,
    'old_plan', v_old_plan,
    'new_plan', p_plan,
    'period_end', v_end
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_set_business_plan(uuid, text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_business_plan(uuid, text, text, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.get_platform_invoice_summary(p_admin_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_summary jsonb;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.platform_admins WHERE user_id = p_admin_user_id
  ) THEN
    RAISE EXCEPTION 'Administrator authorization failed.';
  END IF;

  SELECT jsonb_build_object(
    'invoice_count', COUNT(*)::integer,
    'paid_count', COUNT(*) FILTER (
      WHERE COALESCE(i.amount, 0) > 0
        AND COALESCE(i.amount_paid, 0) >= COALESCE(i.amount, 0)
    )::integer,
    'outstanding_count', COUNT(*) FILTER (
      WHERE COALESCE(i.amount, 0) > COALESCE(i.amount_paid, 0)
    )::integer,
    'total_invoiced', COALESCE(SUM(COALESCE(i.amount, 0)), 0),
    'total_paid', COALESCE(SUM(LEAST(COALESCE(i.amount_paid, 0), COALESCE(i.amount, 0))), 0),
    'total_outstanding', COALESCE(SUM(GREATEST(COALESCE(i.amount, 0) - COALESCE(i.amount_paid, 0), 0)), 0),
    'recent_invoices', COALESCE((
      SELECT jsonb_agg(to_jsonb(recent))
      FROM (
        SELECT i2.id, i2.invoice_number, i2.title, i2.amount, i2.amount_paid,
               i2.status, i2.created_at, b.business_name
        FROM public.invoices i2
        LEFT JOIN public.businesses b ON b.id = i2.business_id
        ORDER BY i2.created_at DESC NULLS LAST
        LIMIT 50
      ) recent
    ), '[]'::jsonb)
  )
  INTO v_summary
  FROM public.invoices i
  WHERE lower(COALESCE(i.status, '')) NOT IN ('draft', 'cancelled', 'canceled');

  RETURN COALESCE(v_summary, '{}'::jsonb);
END;
$function$;

REVOKE ALL ON FUNCTION public.get_platform_invoice_summary(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_platform_invoice_summary(uuid) TO service_role;
