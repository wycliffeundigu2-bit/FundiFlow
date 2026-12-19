import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-supabase-api-version",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
};

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

const prices: Record<string, number> = {
  Starter: 100,
  Growth: 300,
  Business: 700,
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { status: 200, headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return json({ success: false, error: "POST requests only." }, 405);
  }

  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

    const authHeader = req.headers.get("Authorization");

    if (!authHeader?.startsWith("Bearer ")) {
      return json({ success: false, error: "Please sign in first." }, 401);
    }

    const userClient = createClient(url, anonKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false },
    });

    const { data: userData, error: userError } =
      await userClient.auth.getUser();

    if (userError || !userData.user) {
      return json({ success: false, error: "Invalid login session." }, 401);
    }

    const body = await req.json();

    if (body.action !== "submit") {
      return json({ success: false, error: "Unknown action." }, 400);
    }

    const plan = String(body.plan || "");
    const amount = prices[plan];
    const reference = String(body.transaction_reference || "")
      .trim()
      .toUpperCase();

    if (!amount || !/^[A-Z0-9]{6,20}$/.test(reference)) {
      return json({
        success: false,
        error: "Choose a valid plan and enter a valid M-Pesa transaction code.",
      }, 400);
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
      return json({ success: false, error: "Business account not found." }, 404);
    }

    const { data: existing } = await admin
      .from("subscription_payment_submissions")
      .select("id")
      .ilike("transaction_reference", reference)
      .maybeSingle();

    const { data: projectPayment } = await admin
      .from("payments")
      .select("id")
      .ilike("transaction_reference", reference)
      .limit(1)
      .maybeSingle();

    if (existing || projectPayment) {
      return json({
        success: false,
        error: "This M-Pesa transaction code has already been submitted.",
      }, 409);
    }

    const { data: submission, error } = await admin
      .from("subscription_payment_submissions")
      .insert({
        business_id: business.id,
        plan,
        amount,
        transaction_reference: reference,
        status: "Pending",
      })
      .select("id, plan, amount, transaction_reference, status, created_at")
      .single();

    if (error) {
      console.error("Subscription payment submission failed:", error);
      return json({
        success: false,
        error: "Could not save this payment reference. Please try again.",
      }, 500);
    }

    return json({
      success: true,
      message: "Payment reference received. Your subscription will activate after the Pochi payment is verified.",
      submission,
    });
  } catch (error) {
    console.error("Subscription payment error:", error);
    return json({
      success: false,
      error: "Something went wrong. Please try again.",
    }, 500);
  }
});
