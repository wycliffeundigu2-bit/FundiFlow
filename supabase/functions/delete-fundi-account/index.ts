import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json(405, { success: false, error: "Method not allowed." });

  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anonKey || !serviceKey) {
    return json(500, { success: false, error: "Account deletion service is not configured." });
  }

  const authorization = req.headers.get("Authorization") || "";
  if (!authorization.startsWith("Bearer ")) {
    return json(401, { success: false, error: "Please sign in again." });
  }

  const userClient = createClient(url, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: userError } = await userClient.auth.getUser();
  const user = userData?.user;
  if (userError || !user) return json(401, { success: false, error: "Your session is invalid. Sign in again." });

  const admin = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // Never allow a platform founder/admin account to self-delete from the fundi workspace.
  const { data: platformAdmin, error: adminCheckError } = await admin
    .from("platform_admins").select("user_id").eq("user_id", user.id).maybeSingle();
  if (adminCheckError) return json(500, { success: false, error: "Could not verify account permissions." });
  if (platformAdmin) return json(403, { success: false, error: "Founder administrator accounts cannot be deleted from the fundi workspace." });

  const { data: business, error: businessLookupError } = await admin
    .from("businesses").select("id").eq("owner_id", user.id).maybeSingle();
  if (businessLookupError) return json(500, { success: false, error: "Could not verify your business workspace." });
  if (!business) return json(404, { success: false, error: "No business workspace was found for this account." });

  // Delete the owned business first; its declared FK cascades remove its business data.
  // Keep the auth user if database cleanup fails so the user can retry safely.
  const { error: businessDeleteError } = await admin
    .from("businesses").delete().eq("id", business.id).eq("owner_id", user.id);
  if (businessDeleteError) return json(500, { success: false, error: "Your business data could not be removed. Nothing else was deleted." });

  const { error: userDeleteError } = await admin.auth.admin.deleteUser(user.id);
  if (userDeleteError) {
    return json(500, {
      success: false,
      workspace_deleted: true,
      error: "Your business data was deleted, but the login account could not be removed. Contact FundiFlow support to finish account deletion.",
    });
  }

  return json(200, { success: true, message: "Your FundiFlow business data and login account have been permanently deleted." });
});
