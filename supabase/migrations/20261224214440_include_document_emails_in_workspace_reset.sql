-- Include Starter document delivery history in a deliberate workspace reset.
CREATE OR REPLACE FUNCTION public.reset_my_fundi_workspace()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_business_id uuid;
  v_counts jsonb;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'You must be signed in to reset your workspace.';
  END IF;
  SELECT b.id INTO v_business_id
  FROM public.businesses b
  WHERE b.owner_id = v_user_id
  FOR UPDATE;
  IF v_business_id IS NULL THEN
    RAISE EXCEPTION 'No business workspace was found for this account.';
  END IF;

  DELETE FROM public.document_email_logs WHERE business_id = v_business_id;
  DELETE FROM public.feature_usage_unlocks WHERE business_id = v_business_id;
  DELETE FROM public.feature_unlock_payment_submissions WHERE business_id = v_business_id;
  DELETE FROM public.subscription_payment_submissions WHERE business_id = v_business_id;
  DELETE FROM public.subscription_transactions WHERE business_id = v_business_id;

  DELETE FROM public.quotations WHERE business_id = v_business_id;
  DELETE FROM public.invoices WHERE business_id = v_business_id;
  DELETE FROM public.projects WHERE business_id = v_business_id;
  DELETE FROM public.expenses WHERE business_id = v_business_id;
  DELETE FROM public.customers WHERE business_id = v_business_id;

  v_counts := jsonb_build_object(
    'customers', (SELECT count(*) FROM public.customers WHERE business_id = v_business_id),
    'quotations', (SELECT count(*) FROM public.quotations WHERE business_id = v_business_id),
    'invoices', (SELECT count(*) FROM public.invoices WHERE business_id = v_business_id),
    'projects', (SELECT count(*) FROM public.projects WHERE business_id = v_business_id),
    'expenses', (SELECT count(*) FROM public.expenses WHERE business_id = v_business_id),
    'document_emails', (SELECT count(*) FROM public.document_email_logs WHERE business_id = v_business_id)
  );
  RETURN jsonb_build_object('success', true, 'remaining_records', v_counts);
END;
$function$;
