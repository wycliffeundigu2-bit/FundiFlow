-- Starter document customisation and email delivery foundations.
ALTER TABLE public.businesses
  ADD COLUMN IF NOT EXISTS document_settings jsonb NOT NULL DEFAULT '{}'::jsonb;

CREATE OR REPLACE FUNCTION public.enforce_starter_document_customisation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_subscription record;
BEGIN
  IF NEW.document_settings IS NOT DISTINCT FROM OLD.document_settings THEN
    RETURN NEW;
  END IF;

  SELECT plan, status, is_lifetime, current_period_end
    INTO v_subscription
  FROM public.business_subscriptions
  WHERE business_id = NEW.id
  LIMIT 1;

  IF NOT (
    coalesce(v_subscription.is_lifetime, false)
    OR (
      lower(coalesce(v_subscription.plan, 'free')) IN ('starter','growth','business')
      AND lower(coalesce(v_subscription.status, '')) IN ('active','trialing')
      AND (v_subscription.current_period_end IS NULL OR v_subscription.current_period_end > now())
    )
  ) THEN
    RAISE EXCEPTION 'STARTER_FEATURE_REQUIRED: Document customisation requires an active Starter, Growth or Business plan.';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS enforce_starter_document_customisation ON public.businesses;
CREATE TRIGGER enforce_starter_document_customisation
BEFORE UPDATE OF document_settings ON public.businesses
FOR EACH ROW EXECUTE FUNCTION public.enforce_starter_document_customisation();

CREATE TABLE IF NOT EXISTS public.document_email_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  document_type text NOT NULL CHECK (document_type IN ('quotation','invoice')),
  document_id uuid NOT NULL,
  recipient_email text NOT NULL,
  subject text NOT NULL,
  provider text NOT NULL DEFAULT 'resend',
  provider_message_id text,
  status text NOT NULL CHECK (status IN ('sent','failed')),
  error_message text,
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS document_email_logs_business_created_idx
  ON public.document_email_logs (business_id, created_at DESC);

ALTER TABLE public.document_email_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Business owners view document email logs" ON public.document_email_logs;
CREATE POLICY "Business owners view document email logs"
ON public.document_email_logs
FOR SELECT TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.businesses b
    WHERE b.id = document_email_logs.business_id
      AND b.owner_id = (SELECT auth.uid())
  )
);

GRANT SELECT ON public.document_email_logs TO authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.document_email_logs FROM anon, authenticated;
