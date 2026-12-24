-- This trigger function is invoked only by the businesses table trigger.
-- Do not expose it as a callable PostgREST RPC.
REVOKE ALL ON FUNCTION public.enforce_starter_document_customisation() FROM PUBLIC, anon, authenticated;
