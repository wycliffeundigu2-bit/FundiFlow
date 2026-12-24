import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};
const json = (data: unknown, status: number = 200)=>new Response(JSON.stringify(data), {
    status,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json"
    }
  });
Deno.serve(async (req)=>{
  if (req.method === "OPTIONS") return new Response("ok", {
    headers: corsHeaders
  });
  if (req.method !== "POST") return json({
    error: "POST requests only."
  }, 405);
  try {
    const url = Deno.env.get("SUPABASE_URL");
    const anon = Deno.env.get("SUPABASE_ANON_KEY");
    const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

    if (!url || !anon || !service) {
      return json({ error: "Supabase environment configuration is missing." }, 500);
    }

    const auth = req.headers.get("Authorization");
    if (!auth?.startsWith("Bearer ")) return json({
      error: "Sign in first."
    }, 401);
    const userClient = createClient(url, anon, {
      global: {
        headers: {
          Authorization: auth
        }
      },
      auth: {
        persistSession: false
      }
    });
    const { data: userData, error: userError } = await userClient.auth.getUser();
    if (userError || !userData.user) return json({
      error: "Invalid login session."
    }, 401);
    const admin = createClient(url, service, {
      auth: {
        persistSession: false
      }
    });
    const { data: role, error: roleError } = await admin.from("platform_admins").select("user_id").eq("user_id", userData.user.id).maybeSingle();
    if (roleError || !role) return json({
      error: "You are not authorized to access FundiFlow Management."
    }, 403);
    const body = await req.json();
    const action = String(body.action || "dashboard");
    if (action === "dashboard") {
      const [
        businesses,
        businessRows,
        activeBusinesses,
        suspendedBusinesses,
        subs,
        freeSubs,
        starterSubs,
        growthSubs,
        businessPlanSubs,
        pendingSubs,
        pendingFeatures,
        verifiedSubs,
        verifiedFeatures,
        auditRows
      ] = await Promise.all([
        admin.from("businesses").select("id", { count: "exact", head: true }),
        admin.from("businesses").select("id,business_name,phone,email,created_at,account_status,business_subscriptions(plan,status,is_lifetime,current_period_end)").order("created_at", { ascending: false }).limit(100),
        admin.from("businesses").select("id", { count: "exact", head: true }).eq("account_status", "active"),
        admin.from("businesses").select("id", { count: "exact", head: true }).eq("account_status", "suspended"),
        admin.from("business_subscriptions").select("id", { count: "exact", head: true }).eq("status", "active"),
        admin.from("business_subscriptions").select("id", { count: "exact", head: true }).eq("status", "active").eq("plan", "Free"),
        admin.from("business_subscriptions").select("id", { count: "exact", head: true }).eq("status", "active").eq("plan", "Starter"),
        admin.from("business_subscriptions").select("id", { count: "exact", head: true }).eq("status", "active").eq("plan", "Growth"),
        admin.from("business_subscriptions").select("id", { count: "exact", head: true }).eq("status", "active").eq("plan", "Business"),
        admin.from("subscription_payment_submissions").select("id,business_id,plan,amount,transaction_reference,status,created_at,businesses(business_name)").eq("status", "Pending").order("created_at", { ascending: false }),
        admin.from("feature_unlock_payment_submissions").select("id,business_id,feature,amount,transaction_reference,status,created_at,businesses(business_name)").eq("status", "Pending").order("created_at", { ascending: false }),
        admin.from("subscription_payment_submissions").select("amount").eq("status", "Verified"),
        admin.from("feature_unlock_payment_submissions").select("amount").eq("status", "Verified"),
        admin.from("platform_admin_audit_log").select("id,admin_user_id,business_id,action,reason,details,created_at").order("created_at", { ascending: false }).limit(30)
      ]);

      const failed = [
        businesses, businessRows, activeBusinesses, suspendedBusinesses,
        subs, freeSubs, starterSubs, growthSubs, businessPlanSubs,
        pendingSubs, pendingFeatures, verifiedSubs, verifiedFeatures, auditRows
      ].find((x) => x.error);

      if (failed) {
        console.error("Management dashboard query failed:", failed.error);
        return json({ error: "Could not load management data." }, 500);
      }

      const [invoiceSummaryResult] = await Promise.all([
        admin.rpc("get_platform_invoice_summary", { p_admin_user_id: userData.user.id })
      ]);
      if (invoiceSummaryResult.error) {
        console.error("Invoice summary query failed:", invoiceSummaryResult.error);
        return json({ error: "Could not load invoice financial reporting." }, 500);
      }

      const subscriptionRevenue = (verifiedSubs.data || [])
        .reduce((sum, row) => sum + Number(row.amount || 0), 0);

      const featureRevenue = (verifiedFeatures.data || [])
        .reduce((sum, row) => sum + Number(row.amount || 0), 0);

      return json({
        success: true,
        metrics: {
          businesses: businesses.count || 0,
          active_businesses: activeBusinesses.count || 0,
          suspended_businesses: suspendedBusinesses.count || 0,
          active_subscriptions: subs.count || 0,
          pending_payments: (pendingSubs.data || []).length + (pendingFeatures.data || []).length,
          verified_revenue: subscriptionRevenue + featureRevenue,
          subscription_revenue: subscriptionRevenue,
          feature_revenue: featureRevenue,
          subscription_plans: {
            Free: freeSubs.count || 0,
            Starter: starterSubs.count || 0,
            Growth: growthSubs.count || 0,
            Business: businessPlanSubs.count || 0
          }
        },
        businesses: businessRows.data || [],
        subscription_payments: pendingSubs.data || [],
        feature_payments: pendingFeatures.data || [],
        invoice_summary: invoiceSummaryResult.data || {},
        audit_log: auditRows.data || []
      });
    }
    if (action === "suspend_business" || action === "reactivate_business") {
      const businessId = String(body.business_id || "");
      const reason = String(body.reason || "").trim();

      if (!businessId) {
        return json({ error: "Business ID is required." }, 400);
      }

      if (!reason || reason.length < 5) {
        return json({ error: "Please provide a reason of at least 5 characters." }, 400);
      }

      if (reason.length > 1000) {
        return json({ error: "Reason must not exceed 1000 characters." }, 400);
      }

      const { data: result, error } = await admin.rpc("manage_business_account", {
        p_business_id: businessId,
        p_action: action,
        p_reason: reason,
        p_admin_user_id: userData.user.id
      });

      if (error) {
        console.error("Business account management failed:", error);
        return json({ error: error.message || "Could not update business account." }, 400);
      }

      return json({
        success: true,
        message: action === "suspend_business"
          ? "Business account suspended successfully."
          : "Business account reactivated successfully.",
        account: result
      });
    }

    if (action === "set_business_plan") {
      const businessId = String(body.business_id || "");
      const plan = String(body.plan || "");
      const reason = String(body.reason || "").trim();

      if (!businessId) return json({ error: "Business ID is required." }, 400);
      if (!["Free", "Starter", "Growth", "Business"].includes(plan)) {
        return json({ error: "Choose a valid FundiFlow plan." }, 400);
      }
      if (reason.length < 5 || reason.length > 1000) {
        return json({ error: "Provide a reason between 5 and 1000 characters." }, 400);
      }

      const { data: result, error } = await admin.rpc("admin_set_business_plan", {
        p_business_id: businessId,
        p_plan: plan,
        p_reason: reason,
        p_admin_user_id: userData.user.id
      });
      if (error) {
        console.error("Manual subscription plan change failed:", error);
        return json({ error: error.message || "Could not change the subscription plan." }, 400);
      }

      return json({
        success: true,
        message: `${result.business_name}: ${result.old_plan} → ${result.new_plan}. The change has been recorded in the audit log.`,
        subscription: result
      });
    }

    if (action === "subscription_payment") {
      const id = String(body.id || "");
      const decision = String(body.decision || "");

      if (!id) return json({ error: "Payment ID is required." }, 400);

      const { data: row, error } = await admin
        .from("subscription_payment_submissions")
        .select("id,business_id,plan,status")
        .eq("id", id)
        .maybeSingle();

      if (error || !row) {
        return json({ error: "Subscription payment not found." }, 404);
      }

      if (row.status !== "Pending") {
        return json({ error: "This payment is no longer pending." }, 409);
      }

      const now = new Date();

      if (decision === "reject") {
        const { data: rejected, error: updateError } = await admin
          .from("subscription_payment_submissions")
          .update({
            status: "Rejected",
            verified_at: now.toISOString(),
            verified_by: userData.user.id
          })
          .eq("id", id)
          .eq("status", "Pending")
          .select("id")
          .maybeSingle();

        if (updateError || !rejected) {
          return json({ error: "Could not reject payment." }, 409);
        }

        return json({
          success: true,
          message: "Subscription payment rejected."
        });
      }

      if (decision !== "approve") {
        return json({ error: "Choose approve or reject." }, 400);
      }

      if (!["Starter", "Growth", "Business"].includes(row.plan)) {
        return json({ error: "Invalid subscription plan." }, 400);
      }

      const { data: existing, error: existingError } = await admin
        .from("business_subscriptions")
        .select("id,is_lifetime,entitlement_source")
        .eq("business_id", row.business_id)
        .maybeSingle();

      if (existingError) {
        return json({ error: "Could not load business subscription." }, 500);
      }

      // Never overwrite founder or other lifetime entitlements.
      if (existing?.is_lifetime === true) {
        return json({
          error: "This business already has lifetime access. Its subscription cannot be downgraded or replaced by a monthly payment approval."
        }, 409);
      }

      const end = new Date(now);
      end.setMonth(end.getMonth() + 1);

      const values = {
        plan: row.plan,
        status: "active",
        current_period_start: now.toISOString(),
        current_period_end: end.toISOString(),
        updated_at: now.toISOString()
      };

      const saved = existing
        ? await admin
            .from("business_subscriptions")
            .update(values)
            .eq("business_id", row.business_id)
            .eq("is_lifetime", false)
        : await admin
            .from("business_subscriptions")
            .insert({
              business_id: row.business_id,
              ...values,
              created_at: now.toISOString()
            });

      if (saved.error) {
        console.error("Subscription activation failed:", saved.error);
        return json({ error: "Could not activate the subscription." }, 500);
      }

      const { data: verified, error: markError } = await admin
        .from("subscription_payment_submissions")
        .update({
          status: "Verified",
          verified_at: now.toISOString(),
          verified_by: userData.user.id
        })
        .eq("id", id)
        .eq("status", "Pending")
        .select("id")
        .maybeSingle();

      if (markError || !verified) {
        return json({
          error: "Subscription activated, but payment status needs reconciliation."
        }, 500);
      }

      return json({
        success: true,
        message: `${row.plan} subscription activated.`
      });
    }
    if (action === "feature_payment") {
      const id = String(body.id || "");
      const decision = String(body.decision || "");

      if (!id) return json({ error: "Payment ID is required." }, 400);

      const { data: row, error } = await admin
        .from("feature_unlock_payment_submissions")
        .select("id,business_id,feature,status,amount")
        .eq("id", id)
        .maybeSingle();

      if (error || !row) {
        return json({ error: "Feature unlock payment not found." }, 404);
      }

      if (decision === "reject") {
        if (row.status !== "Pending") {
          return json({ error: "This payment is no longer pending." }, 409);
        }

        const { data: rejected, error: updateError } = await admin
          .from("feature_unlock_payment_submissions")
          .update({
            status: "Rejected",
            verified_at: new Date().toISOString(),
            verified_by: userData.user.id
          })
          .eq("id", id)
          .eq("status", "Pending")
          .select("id")
          .maybeSingle();

        if (updateError || !rejected) {
          return json({ error: "Could not reject feature payment." }, 409);
        }

        return json({
          success: true,
          message: "Feature unlock payment rejected."
        });
      }

      if (decision !== "approve") {
        return json({ error: "Choose approve or reject." }, 400);
      }

      if (Number(row.amount) !== 50) {
        return json({ error: "Invalid feature unlock payment amount." }, 400);
      }

      if (!["customers", "quotations", "invoices", "projects"].includes(row.feature)) {
        return json({ error: "Invalid feature category." }, 400);
      }

      const { data: existingUnlock, error: existingError } = await admin
        .from("feature_usage_unlocks")
        .select("id")
        .eq("payment_submission_id", row.id)
        .maybeSingle();

      if (existingError) {
        return json({ error: "Could not check existing feature unlock." }, 500);
      }

      if (existingUnlock) {
        if (row.status === "Pending") {
          const { error: reconcileError } = await admin
            .from("feature_unlock_payment_submissions")
            .update({
              status: "Verified",
              verified_at: new Date().toISOString(),
              verified_by: userData.user.id
            })
            .eq("id", id)
            .eq("status", "Pending");

          if (reconcileError) {
            return json({
              error: "Unlock exists, but payment status reconciliation failed."
            }, 500);
          }
        }

        return json({
          success: true,
          message: `${row.feature} already has this payment's 30-slot unlock for the current calendar month.`
        });
      }

      if (row.status !== "Pending") {
        return json({ error: "This payment is no longer pending." }, 409);
      }

      const now = new Date();
      const monthStart = new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)
      );
      const nextMonth = new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)
      );

      const { error: unlockError } = await admin
        .from("feature_usage_unlocks")
        .insert({
          business_id: row.business_id,
          feature: row.feature,
          month_start: monthStart.toISOString().slice(0, 10),
          expires_at: nextMonth.toISOString(),
          payment_submission_id: row.id,
          approved_by: userData.user.id
        });

      if (unlockError) {
        console.error("Feature unlock activation failed:", unlockError);
        return json({ error: "Could not activate feature unlock." }, 500);
      }

      const { data: verified, error: markError } = await admin
        .from("feature_unlock_payment_submissions")
        .update({
          status: "Verified",
          verified_at: now.toISOString(),
          verified_by: userData.user.id
        })
        .eq("id", id)
        .eq("status", "Pending")
        .select("id")
        .maybeSingle();

      if (markError || !verified) {
        return json({
          error: "Unlock recorded, but payment status needs reconciliation. Do not approve another payment."
        }, 500);
      }

      return json({
        success: true,
        message: `${row.feature} unlocked with 30 additional entries until the end of this calendar month.`
      });
    }
    return json({
      error: "Unknown management action."
    }, 400);
  } catch (error) {
    console.error("Platform management error:", error);
    return json({
      error: "Unexpected management service error."
    }, 500);
  }
});
