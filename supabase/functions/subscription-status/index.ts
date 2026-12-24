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

    const { data: submissions, error: submissionsError } = await supabase
      .from("subscription_payment_submissions")
      .select("created_at, plan, amount, status, transaction_reference, verified_at")
      .eq("business_id", business.id)
      .order("created_at", { ascending: false });

    // Only verified gateway transactions with an actual M-Pesa receipt number
    // are shown as completed transactions. Pending manual Pochi submissions
    // are shown separately with their submitted reference and status.
    const { data: transactions, error: transactionsError } = await supabase
      .from("subscription_transactions")
      .select("created_at, plan, amount, status, mpesa_receipt_number, verified_at")
      .eq("business_id", business.id)
      .not("verified_at", "is", null)
      .not("mpesa_receipt_number", "is", null)
      .order("created_at", { ascending: false });

    if (submissionsError || transactionsError) {
      console.error("Subscription billing history query failed:", {
        submissionsError: submissionsError?.message || null,
        transactionsError: transactionsError?.message || null,
      });
    }

    const billingHistory = [
      ...(submissions || []).map((item) => ({
        created_at: item.created_at,
        plan: item.plan,
        amount: item.amount,
        status: item.status,
        receipt_reference: item.transaction_reference,
        source: "Pochi la Biashara submission",
      })),
      ...(transactions || []).map((item) => ({
        created_at: item.created_at,
        plan: item.plan,
        amount: item.amount,
        status: "Verified",
        receipt_reference: item.mpesa_receipt_number,
        source: "Verified M-Pesa transaction",
      })),
    ].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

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
    const normalizedPlan = String(subscription?.plan || "Free").toLowerCase();
    const normalizedStatus = String(subscription?.status || "active").toLowerCase();
    const lifetime = subscription?.is_lifetime === true;
    const periodCurrent = !subscription?.current_period_end ||
      new Date(subscription.current_period_end).getTime() > Date.now();
    const subscriptionActive = lifetime || (
      ["active", "trialing"].includes(normalizedStatus) && periodCurrent
    );
    const planRank = { free: 0, starter: 1, growth: 2, business: 3 };
    const rank = subscriptionActive ? (planRank[normalizedPlan] ?? 0) : 0;
    const entitlements = {
      professional_pdfs: rank >= 1,
      email_delivery: rank >= 1,
      document_customization: rank >= 1,
      team_management: rank >= 2,
      project_assignments: rank >= 2,
      team_collaboration: rank >= 2,
      advanced_insights: rank >= 2,
      expanded_management_controls: rank >= 3,
      advanced_reports: rank >= 3,
      priority_support: rank >= 3,
      cloud_sync: true,
      basic_reports: true,
      data_export: true,
      invoice_balance_tracking: true,
      automated_cloud_backups: false,
    };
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
      entitlements,
      billing_history: billingHistory,
      transaction_history_warning: submissionsError || transactionsError
        ? "Subscription loaded, but some billing history is temporarily unavailable."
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
