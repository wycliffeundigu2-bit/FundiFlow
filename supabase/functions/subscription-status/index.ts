import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-api-version",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
};

const respond = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return respond({ success: false, error: "POST requests only." }, 405);
  }

  let stage = "initialization";

  try {
    stage = "authentication";

    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return respond({
        success: false,
        error: "Authentication required. Please sign in again.",
      }, 401);
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

    if (!supabaseUrl || !serviceKey) {
      throw new Error("Supabase server configuration is incomplete.");
    }

    const supabase = createClient(supabaseUrl, serviceKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    });

    const token = authHeader.substring(7);
    const { data: authData, error: authError } =
      await supabase.auth.getUser(token);

    if (authError || !authData.user) {
      return respond({
        success: false,
        error: "Your session is invalid. Please sign in again.",
      }, 401);
    }

    stage = "business lookup";

    const { data: business, error: businessError } = await supabase
      .from("businesses")
      .select("id,created_at")
      .eq("owner_id", authData.user.id)
      .limit(1)
      .maybeSingle();

    if (businessError) throw businessError;

    if (!business) {
      return respond({
        success: false,
        error: "No business account was found for this user.",
      }, 404);
    }

    stage = "subscription lookup";

    const { data: subscription, error: subscriptionError } =
      await supabase
        .from("business_subscriptions")
        .select(
          "plan, status, current_period_start, current_period_end, is_lifetime, entitlement_source"
        )
        .eq("business_id", business.id)
        .maybeSingle();

    if (subscriptionError) throw subscriptionError;

    stage = "transaction history";

    const { data: transactions, error: transactionsError } =
      await supabase
        .from("subscription_transactions")
        .select(
          "created_at, plan, amount, status, mpesa_receipt_number"
        )
        .eq("business_id", business.id)
        .order("created_at", { ascending: false });

    if (transactionsError) {
      console.error("Transaction history query failed:", {
        message: transactionsError.message,
        code: transactionsError.code,
        details: transactionsError.details,
        hint: transactionsError.hint,
      });
    }

    const trialStartedAt = business.created_at ? new Date(business.created_at) : null;
    let trialEndsAt: Date | null = null;
    if (trialStartedAt) {
      const targetMonth = trialStartedAt.getUTCMonth() + 10;
      const targetYear = trialStartedAt.getUTCFullYear() + Math.floor(targetMonth / 12);
      const normalizedMonth = targetMonth % 12;
      const lastDay = new Date(Date.UTC(targetYear, normalizedMonth + 1, 0)).getUTCDate();
      trialEndsAt = new Date(Date.UTC(
        targetYear,
        normalizedMonth,
        Math.min(trialStartedAt.getUTCDate(), lastDay),
        trialStartedAt.getUTCHours(),
        trialStartedAt.getUTCMinutes(),
        trialStartedAt.getUTCSeconds(),
        trialStartedAt.getUTCMilliseconds(),
      ));
    }
    const trialActive = Boolean(trialEndsAt && Date.now() < trialEndsAt.getTime());
    const freeTrial = {
      started_at: trialStartedAt?.toISOString() || null,
      ends_at: trialEndsAt?.toISOString() || null,
      active: trialActive,
      days_remaining: trialActive
        ? Math.max(0, Math.ceil((trialEndsAt!.getTime() - Date.now()) / 86400000))
        : 0,
    };

    return respond({
      success: true,
      subscription: subscription || {
        plan: "Free",
        status: "active",
        current_period_start: null,
        current_period_end: null,
        is_lifetime: false,
        entitlement_source: "free",
      },
      free_trial: freeTrial,
      transactions: transactions || [],
      transaction_history_warning: transactionsError
        ? "Subscription loaded, but payment history is temporarily unavailable."
        : null,
    });

  } catch (error) {
    console.error("Subscription status failure:", {
      stage,
      message: error instanceof Error ? error.message : String(error),
      error,
    });

    return respond({
      success: false,
      error: error instanceof Error
        ? error.message
        : "Could not load subscription information.",
      stage,
    }, 500);
  }
});
