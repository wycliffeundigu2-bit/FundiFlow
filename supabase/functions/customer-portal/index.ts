
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

async function hashToken(token: string) {
  const bytes = new TextEncoder().encode(token);
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function createToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes)
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return json({ error: "POST requests only." }, 405);
  }

  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

    const admin = createClient(url, serviceKey, {
      auth: { persistSession: false },
    });

    const body = await req.json();
    const action = body.action;

    // CREATE A PRIVATE CUSTOMER LINK
    if (action === "create_link") {
      const authHeader = req.headers.get("Authorization");

      if (!authHeader?.startsWith("Bearer ")) {
        return json({ error: "Please sign in first." }, 401);
      }

      const userClient = createClient(url, anonKey, {
        global: { headers: { Authorization: authHeader } },
        auth: { persistSession: false },
      });

      const { data: userData, error: userError } =
        await userClient.auth.getUser();

      if (userError || !userData.user) {
        return json({ error: "Invalid login session." }, 401);
      }

      const user = userData.user;
      const { customer_id } = body;

      if (!customer_id) {
        return json({ error: "Customer ID is required." }, 400);
      }

      const { data: business, error: businessError } =
  await admin
    .from("businesses")
    .select("id, business_name")
    .eq("owner_id", user.id)
    .maybeSingle();

if (businessError) {
  console.error("Business lookup failed:", businessError);

  return json({
    error: "Business lookup failed: " + businessError.message,
    code: businessError.code
  }, 500);
}

if (!business) {
  return json({
    error: "No business found for the signed-in account."
  }, 404);
}
      const { data: customer, error: customerError } = await admin
        .from("customers")
        .select("id, name")
        .eq("id", customer_id)
        .eq("business_id", business.id)
        .maybeSingle();

      if (customerError || !customer) {
        return json({ error: "Customer not found." }, 404);
      }

      const token = createToken();
      const tokenHash = await hashToken(token);
      const expiresAt = new Date(
        Date.now() + 90 * 24 * 60 * 60 * 1000
      ).toISOString();

      const { error: insertError } = await admin
        .from("customer_portal_links")
        .insert({
          business_id: business.id,
          customer_id: customer.id,
          token_hash: tokenHash,
          expires_at: expiresAt,
          portal_mode: body.quotation_id ? "quotation" : "customer",
          quotation_id: body.quotation_id || null,
        });

      if (insertError) {
        return json({ error: "Could not create customer link." }, 500);
      }

      // Publish the requested quotation only after the secure customer link exists.
      if (body.quotation_id) {
        const { data: quotation, error: quotationLookupError } = await admin
          .from("quotations")
          .select("id, status")
          .eq("id", body.quotation_id)
          .eq("customer_id", customer.id)
          .eq("business_id", business.id)
          .maybeSingle();
        if (quotationLookupError || !quotation) {
          await admin.from("customer_portal_links").delete().eq("token_hash", tokenHash);
          return json({ error: "Quotation not found for this customer." }, 404);
        }
        if (quotation.status === "Draft") {
          const { error: publishError } = await admin.from("quotations")
            .update({ status: "Sent" })
            .eq("id", quotation.id)
            .eq("business_id", business.id)
            .eq("customer_id", customer.id)
            .eq("status", "Draft");
          if (publishError) {
            await admin.from("customer_portal_links").delete().eq("token_hash", tokenHash);
            return json({ error: "The quotation link was created, but the quotation could not be published." }, 500);
          }
        } else if (!["Sent", "Viewed"].includes(quotation.status)) {
          await admin.from("customer_portal_links").delete().eq("token_hash", tokenHash);
          return json({ error: "This quotation is no longer available to publish." }, 409);
        }
      }

      let portalLink = null;

      if (body.portal_url) {
        const portalUrl = new URL(body.portal_url);

        if (!["https:", "http:"].includes(portalUrl.protocol)) {
          return json({ error: "Invalid portal URL." }, 400);
        }

        portalUrl.searchParams.set("token", token);
        portalLink = portalUrl.toString();
      }

      return json({
        success: true,
        customer_name: customer.name,
        token,
        portal_link: portalLink,
        expires_at: expiresAt,
      });
    }


    // REVOKE PRIVATE LINKS ASSOCIATED WITH A QUOTATION.
    if (action === "revoke_quotation_links") {
      const authHeader = req.headers.get("Authorization");
      if (!authHeader?.startsWith("Bearer ")) {
        return json({ error: "Please sign in first." }, 401);
      }

      const userClient = createClient(url, anonKey, {
        global: { headers: { Authorization: authHeader } },
        auth: { persistSession: false },
      });
      const { data: userData, error: userError } = await userClient.auth.getUser();
      if (userError || !userData.user) {
        return json({ error: "Invalid login session." }, 401);
      }

      const quotationId = body.quotation_id;
      if (!quotationId) return json({ error: "Quotation ID is required." }, 400);

      const { data: business, error: businessError } = await admin
        .from("businesses")
        .select("id")
        .eq("owner_id", userData.user.id)
        .maybeSingle();
      if (businessError || !business) {
        return json({ error: "Business not found for the signed-in account." }, 404);
      }

      const { data: quotation, error: quotationError } = await admin
        .from("quotations")
        .select("id")
        .eq("id", quotationId)
        .eq("business_id", business.id)
        .maybeSingle();
      if (quotationError || !quotation) {
        return json({ error: "Quotation not found." }, 404);
      }

      const { data: revoked, error: revokeError } = await admin
        .from("customer_portal_links")
        .update({ revoked_at: new Date().toISOString() })
        .eq("business_id", business.id)
        .eq("quotation_id", quotation.id)
        .is("revoked_at", null)
        .select("id");
      if (revokeError) {
        console.error("Quotation link revocation failed:", revokeError);
        return json({ error: "Could not revoke the quotation link." }, 500);
      }

      return json({
        success: true,
        revoked_count: (revoked || []).length,
        message: "Private quotation link revoked."
      });
    }

    // CUSTOMER SUBMITS AN M-PESA PAYMENT REFERENCE FOR AN INVOICE.
    // This creates a pending record only; it never marks the invoice paid.
    if (action === "submit_invoice_payment") {
      const { token, invoice_id, amount, transaction_reference } = body;
      if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) {
        return json({ error: "Invalid customer link." }, 401);
      }
      const paymentAmount = Number(amount);
      const reference = String(transaction_reference || "").trim().toUpperCase();
      if (!invoice_id || !Number.isFinite(paymentAmount) || paymentAmount <= 0 ||
          !/^[A-Z0-9]{6,20}$/.test(reference)) {
        return json({ error: "Enter a valid amount and M-Pesa transaction code." }, 400);
      }
      const tokenHash = await hashToken(token);
      const { data: link, error: linkError } = await admin.from("customer_portal_links")
        .select("customer_id, business_id, expires_at, revoked_at, portal_mode, quotation_id")
        .eq("token_hash", tokenHash).maybeSingle();
      if (linkError || !link || link.revoked_at ||
          (link.expires_at && new Date(link.expires_at).getTime() < Date.now())) {
        return json({ error: "Customer link is invalid or expired." }, 401);
      }
      if (link.portal_mode === "quotation" || link.quotation_id) {
        return json({ error: "This private link is for quotation review only." }, 403);
      }
      const { data: invoice, error: invoiceError } = await admin.from("invoices")
        .select("id, amount, amount_paid, status")
        .eq("id", invoice_id).eq("customer_id", link.customer_id)
        .eq("business_id", link.business_id).maybeSingle();
      if (invoiceError || !invoice) return json({ error: "Invoice not found." }, 404);
      if (["Draft", "Cancelled"].includes(invoice.status)) return json({ error: "This invoice is not available for payment yet." }, 409);
      const balance = Math.max(0, Number(invoice.amount || 0) - Number(invoice.amount_paid || 0));
      if (paymentAmount > balance || balance <= 0) {
        return json({ error: "The payment amount exceeds the outstanding invoice balance." }, 400);
      }
      const { data: duplicate, error: duplicateError } = await admin.from("payments")
        .select("id").ilike("transaction_reference", reference).limit(1).maybeSingle();
      if (duplicateError) {
  console.error("Payment duplicate check failed:", duplicateError);
  return json({ error: "Could not validate the transaction code." }, 500);
}
      const { data: subscriptionDuplicate, error: subscriptionDuplicateError } = await admin.from("subscription_payment_submissions")
        .select("id").ilike("transaction_reference", reference).limit(1).maybeSingle();
      if (subscriptionDuplicateError) {
  console.error("Subscription duplicate check failed:", subscriptionDuplicateError);
  return json({ error: "Could not validate the transaction code." }, 500);
}
      if (duplicate || subscriptionDuplicate) return json({ error: "This M-Pesa transaction code has already been submitted." }, 409);
      const { data: payment, error: paymentError } = await admin.from("payments")
        .insert({ invoice_id, amount: paymentAmount, payment_method: "M-Pesa",
          transaction_reference: reference, verified: false })
        .select("id, invoice_id, amount, transaction_reference, verified, created_at")
        .single();
      if (paymentError) {
        console.error("Invoice payment submission failed:", paymentError);
        if (paymentError.code === "23505") {
          return json({ error: "This M-Pesa transaction code has already been submitted." }, 409);
        }
        return json({ error: "Could not save the payment reference. Please contact the fundi." }, 500);
      }
      return json({ success: true, message: "Payment reference submitted. It will be added to your invoice after the fundi verifies it.", payment });
    }

    // CUSTOMER ACCEPTS OR REJECTS A QUOTATION
    if (action === "respond_to_quotation") {
      const { token, quotation_id, decision, rejection_reason } = body;

      if (
        typeof token !== "string" ||
        !/^[a-f0-9]{64}$/.test(token)
      ) {
        return json({ error: "Invalid customer link." }, 401);
      }

      if (!quotation_id || !["Accepted", "Rejected"].includes(decision)) {
        return json({ error: "Invalid quotation response." }, 400);
      }

      const tokenHash = await hashToken(token);

      const { data: link, error: linkError } = await admin
        .from("customer_portal_links")
        .select("customer_id, business_id, expires_at, revoked_at, portal_mode, quotation_id")
        .eq("token_hash", tokenHash)
        .maybeSingle();

      if (
        linkError ||
        !link ||
        link.revoked_at ||
        (link.expires_at &&
          new Date(link.expires_at).getTime() < Date.now())
      ) {
        return json({ error: "Customer link is invalid or expired." }, 401);
      }

      if (link.quotation_id && link.quotation_id !== quotation_id) {
        return json({ error: "This private link is for a different quotation." }, 403);
      }

      if (
        decision === "Rejected" &&
        (!rejection_reason || !rejection_reason.trim())
      ) {
        return json({
          error: "Please provide a reason for rejecting the quotation."
        }, 400);
      }

      const { data: quotation, error: quotationError } = await admin
        .from("quotations")
        .select("id, status")
        .eq("id", quotation_id)
        .eq("customer_id", link.customer_id)
        .eq("business_id", link.business_id)
        .maybeSingle();

      if (quotationError || !quotation) {
        return json({ error: "Quotation not found." }, 404);
      }

      if (!["Sent", "Viewed"].includes(quotation.status)) {
        return json({
          error: "This quotation has already been responded to or is no longer available."
        }, 409);
      }

      const { data: updated, error: updateError } = await admin
        .from("quotations")
        .update({
          status: decision,
          customer_response_at: new Date().toISOString(),
          rejection_reason: decision === "Rejected"
            ? rejection_reason.trim()
            : null
        })
        .eq("id", quotation_id)
        .eq("customer_id", link.customer_id)
        .eq("business_id", link.business_id)
        .in("status", ["Sent", "Viewed"])
        .select("id, status, customer_response_at, rejection_reason")
        .maybeSingle();

      if (updateError || !updated) {
        console.error("Quotation response failed:", updateError);
        return json({
          error: "Could not save your response. Please refresh and try again."
        }, 409);
      }

      return json({
        success: true,
        message: "Your quotation response has been saved.",
        quotation: updated
      });
    }


    
    // VERIFY A CUSTOMER LINK AND LOAD THEIR DATA
    if (action === "view") {
      const token = body.token;

      if (
        typeof token !== "string" ||
        !/^[a-f0-9]{64}$/.test(token)
      ) {
        return json({ error: "Invalid customer link." }, 401);
      }

      const tokenHash = await hashToken(token);

      const { data: link, error: linkError } = await admin
        .from("customer_portal_links")
        .select("customer_id, business_id, expires_at, revoked_at, portal_mode, quotation_id")
        .eq("token_hash", tokenHash)
        .maybeSingle();

      if (
        linkError ||
        !link ||
        link.revoked_at ||
        (link.expires_at &&
          new Date(link.expires_at).getTime() < Date.now())
      ) {
        return json({ error: "This customer link is invalid or expired." }, 401);
      }

      // Mark newly opened Sent quotations as Viewed.
      let viewedQuery = admin
        .from("quotations")
        .update({ status: "Viewed" })
        .eq("customer_id", link.customer_id)
        .eq("business_id", link.business_id)
        .eq("status", "Sent");
      if (link.quotation_id) viewedQuery = viewedQuery.eq("id", link.quotation_id);
      const { error: viewedError } = await viewedQuery;

      if (viewedError) {
        console.error("Could not update quotation view status:", viewedError);
        return json({
          error: "Could not update quotation view status."
        }, 500);
      }

      // Quotation links are scoped to one quotation and do not expose
      // the customer's invoices, payments or project history.
      let quotationQuery = admin.from("quotations").select("*")
        .eq("customer_id", link.customer_id)
        .eq("business_id", link.business_id);
      if (link.quotation_id) quotationQuery = quotationQuery.eq("id", link.quotation_id);

      let invoiceQuery = admin.from("invoices").select("*")
        .eq("customer_id", link.customer_id)
        .eq("business_id", link.business_id);
      let projectQuery = admin.from("projects").select("*")
        .eq("customer_id", link.customer_id)
        .eq("business_id", link.business_id);
      if (link.portal_mode === "quotation") {
        invoiceQuery = invoiceQuery.limit(0);
        projectQuery = projectQuery.limit(0);
      }

      const [
        customerResult,
        businessResult,
        quotationResult,
        invoiceResult,
        projectResult
      ] = await Promise.all([
        admin.from("customers").select("*")
          .eq("id", link.customer_id)
          .eq("business_id", link.business_id)
          .single(),
        admin.from("businesses").select("business_name, phone")
          .eq("id", link.business_id)
          .single(),
        quotationQuery,
        invoiceQuery,
        projectQuery
      ]);

      if (
        customerResult.error ||
        businessResult.error ||
        quotationResult.error ||
        invoiceResult.error ||
        projectResult.error
      ) {
        return json({
          error: "Could not load customer information."
        }, 500);
      }

      // Load all item rows belonging to these quotations.
      const quotationIds = (quotationResult.data || []).map(
        (quotation) => quotation.id
      );

      let quotationsWithItems = quotationResult.data || [];

      if (quotationIds.length > 0) {
        const { data: itemData, error: itemError } = await admin
          .from("quotation_items")
          .select(
            "id, quotation_id, item_name, description, quantity, unit_price, line_total"
          )
          .in("quotation_id", quotationIds);

        if (itemError) {
          console.error("Could not load quotation items:", itemError);
          return json({
            error: "Could not load quotation details."
          }, 500);
        }

        const itemsByQuotation: Record<string, any[]> = {};

        for (const item of itemData || []) {
          if (!itemsByQuotation[item.quotation_id]) {
            itemsByQuotation[item.quotation_id] = [];
          }

          itemsByQuotation[item.quotation_id].push({
            id: item.id,
            item_name: item.item_name,
            description: item.description,
            quantity: item.quantity,
            unit_amount: item.unit_price,
            total_amount: item.line_total
          });
        }

        quotationsWithItems = quotationsWithItems.map((quotation) => {
          const items = itemsByQuotation[quotation.id] || [];

          const subtotal = items.length > 0
            ? items.reduce(
                (sum, item) => sum + Number(item.total_amount),
                0
              )
            : null;

          return {
            ...quotation,
            items,
            subtotal
          };
        });
      }

      // Load customer payment submissions; the portal labels pending and verified records separately.
      const invoiceIds = (invoiceResult.data || []).map(
        (invoice) => invoice.id
      );

      let payments: unknown[] = [];

      if (invoiceIds.length > 0) {
        const { data: paymentData, error: paymentError } = await admin
          .from("payments")
          .select("id, invoice_id, amount, payment_method, transaction_reference, verified, created_at")
          .in("invoice_id", invoiceIds);

        if (paymentError) {
          return json({
            error: "Could not load payment history."
          }, 500);
        }

        payments = paymentData || [];
      }

      // Published portfolio work is a public-facing business showcase.
      // It is intentionally independent of this customer's private records.
      const { data: portfolioItems, error: portfolioError } = await admin
        .from("portfolio_items")
        .select("id, title, description, category, image_paths, created_at")
        .eq("business_id", link.business_id)
        .eq("published", true)
        .order("display_order", { ascending: true })
        .order("created_at", { ascending: false });

      if (portfolioError) {
        console.error("Could not load business portfolio:", portfolioError);
        return json({ error: "Could not load the business portfolio." }, 500);
      }

      // The bucket is private: issue short-lived signed URLs only for
      // published portfolio photos rather than exposing raw storage paths.
      const portfolioWithUrls = await Promise.all((portfolioItems || []).map(async (item) => {
        const signedUrls: string[] = [];
        for (const path of item.image_paths || []) {
          const { data: signed, error: signedError } = await admin.storage
            .from("fundi-portfolio")
            .createSignedUrl(path, 60 * 60);
          if (signedError || !signed?.signedUrl) {
            console.error("Portfolio photo signing failed:", signedError);
            continue;
          }
          signedUrls.push(signed.signedUrl);
        }
        return {
          id: item.id,
          title: item.title,
          description: item.description,
          category: item.category,
          image_urls: signedUrls,
          created_at: item.created_at
        };
      }));

      return json({
        success: true,
        portal_mode: link.portal_mode || (link.quotation_id ? "quotation" : "customer"),
        quotation_id: link.quotation_id || null,
        customer: customerResult.data,
        business: businessResult.data,
        quotations: quotationsWithItems,
        invoices: invoiceResult.data || [],
        projects: projectResult.data || [],
        payments,
        portfolio: portfolioWithUrls
      });
    }


    return json({ error: "Unknown action." }, 400);

  } catch (error) {
    console.error("Customer portal error:", error);
    return json({ error: "Something went wrong. Please try again." }, 500);
  }
});
