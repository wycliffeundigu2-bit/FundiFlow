// Public browser configuration for FundiFlow.
// The publishable key is designed for frontend use. Never place a service_role key here.
const SUPABASE_URL = "https://lrcemxsqrpmkbrzdycwh.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_Wldx3aOrGJpQcarU8fvzwg__CT-fOlO";

window.supabaseClient = window.supabase.createClient(
  SUPABASE_URL,
  SUPABASE_PUBLISHABLE_KEY
);
