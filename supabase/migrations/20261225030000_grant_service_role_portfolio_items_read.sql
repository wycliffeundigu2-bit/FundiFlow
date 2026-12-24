-- Allow the customer-portal Edge Function (service_role) to read
-- published business portfolio records. RLS remains enabled; this is
-- a server-side role grant and does not expose the table to anon/authenticated.
GRANT SELECT ON TABLE public.portfolio_items TO service_role;
