-- Harden privileged functions used by authenticated workspace flows.
-- Keep the user-facing RPCs available only to authenticated users; their bodies
-- validate auth.uid() and business ownership before touching protected rows.
ALTER FUNCTION public.rls_auto_enable() SET search_path = '';
REVOKE ALL ON FUNCTION public.rls_auto_enable() FROM PUBLIC, anon, authenticated;

ALTER FUNCTION public.redeem_founder_code(text) SET search_path = '';
ALTER FUNCTION public.redeem_founder_code(text, uuid) SET search_path = '';
ALTER FUNCTION public.save_draft_quotation(uuid, uuid, text, text, text, date, text, text, numeric, jsonb) SET search_path = '';
ALTER FUNCTION public.verify_customer_invoice_payment(uuid) SET search_path = '';
