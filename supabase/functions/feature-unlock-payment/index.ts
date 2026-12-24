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

const allowedFeatures = new Set(["customers", "quotations", "invoices", "projects"]);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return respond({ success: false, error: "POST requests only." }, 405);

  try {
    const url = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !anonKey || !serviceKey) {
      return respond({ success: false, error: "Supabase server configuration is incomplete." }, 500);
    }

    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return respond({ success: false, error: "Please sign in first." }, 401);
    }

    const userClient = createClient(url, anonKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false },
    });
    const { data: userData, error: userError } = await userClient.auth.getUser();
    if (userError || !userData.user) {
      return respond({ success: false, error: "Your login session is invalid. Please sign in again." }, 401);
    }

    const body = await req.json();
    const feature = String(body.feature || "").trim().toLowerCase();
    const reference = String(body.transaction_reference || "").trim().toUpperCase();
    if (!allowedFeatures.has(feature)) {
      return respond({ success: false, error: "Choose a valid feature to unlock." }, 400);
    }
    if (!/^[A-Z0-9]{6,20}$/.test(reference)) {
      return respond({ success: false, error: "Enter a valid M-Pesa transaction code." }, 400);
    }

    const admin = createClient(url, serviceKey, {
      auth: { persistSession: false },
    });
    const { data: business, error: businessError } = await admin
      .from("businesses")
      .select("id")
      .eq("owner_id", userData.user.id)
      .maybeSingle();
    if (businessError || !business) {
      return respond({ success: false, error: "Your business account could not be found." }, 404);
    }

    const { data: subscription, error: subscriptionError } = await admin
      .from("business_subscriptions")
      .select("plan,status,is_lifetime,current_period_end")
      .eq("business_id", business.id)
      .maybeSingle();
    if (subscriptionError) {
      return respond({ success: false, error: "Could not verify your current subscription." }, 500);
    }
    const plan = String(subscription?.plan || "Free").toLowerCase();
    const active = ["active", "trialing"].includes(String(subscription?.status || "active").toLowerCase());
    const periodCurrent = !subscription?.current_period_end ||
      new Date(subscription.current_period_end).getTime() > Date.now();
    if (subscription?.is_lifetime === true ||
        (["starter", "growth", "business"].includes(plan) && active && periodCurrent)) {
      return respond({ success: false, error: "Your current subscription already includes this feature allowance. No KES 50 unlock is needed." }, 409);
    }

    const { data: duplicateSubmission, error: duplicateError } = await admin
      .from("feature_unlock_payment_submissions")
      .select("id")
      .ilike("transaction_reference", reference)
      .limit(1)
      .maybeSingle();
    if (duplicateError) throw duplicateError;

    const { data: existingPayment, error: paymentError } = await admin
      .from("payments")
      .select("id")
      .ilike("transaction_reference", reference)
      .limit(1)
      .maybeSingle();
    if (paymentError) throw paymentError;

    if (duplicateSubmission || existingPayment) {
      return respond({ success: false, error: "This M-Pesa transaction code has already been submitted." }, 409);
    }

    const { data: submission, error: insertError } = await admin
      .from("feature_unlock_payment_submissions")
      .insert({
        business_id: business.id,
        feature,
        amount: 50,
        transaction_reference: reference,
        status: "Pending",
      })
      .select("id,feature,amount,transaction_reference,status,created_at")
      .single();

    if (insertError) {
      console.error("Feature unlock payment submission failed:", insertError);
      return respond({ success: false, error: "Could not save this M-Pesa reference. Please try again." }, 500);
    }

    return respond({
      success: true,
      message: "Your KES 50 payment reference has been received. FundiFlow will add 30 entries to this feature after the receipt is verified.",
      submission,
    });
  } catch (error) {
    console.error("Feature unlock payment error:", error);
    return respond({
      success: false,
      error: error instanceof Error ? error.message : "Something went wrong. Please try again.",
    }, 500);
  }
});
