import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { PDFDocument, StandardFonts, rgb } from "https://esm.sh/pdf-lib@1.17.1";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function respond(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function escapeHtml(value: unknown) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[char] || char));
}

function safeColor(value: unknown) {
  const color = String(value || "#2563eb");
  return /^#[0-9a-fA-F]{6}$/.test(color) ? color : "#2563eb";
}

function colorParts(hex: string) {
  return {
    r: parseInt(hex.slice(1, 3), 16) / 255,
    g: parseInt(hex.slice(3, 5), 16) / 255,
    b: parseInt(hex.slice(5, 7), 16) / 255,
  };
}

function base64(bytes: Uint8Array) {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function money(value: unknown, currency = "KES") {
  const amount = Number(value || 0);
  return `${currency} ${amount.toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

async function makePdf(input: {
  type: "quotation" | "invoice";
  number: string;
  title: string;
  description: string;
  businessName: string;
  businessPhone: string;
  businessEmail: string;
  customerName: string;
  customerEmail: string;
  currency: string;
  amount: number;
  paid: number;
  dueDate: string;
  validUntil: string;
  paymentTerms: string;
  notes: string;
  items: Array<{ name: string; description: string; quantity: number; unitPrice: number; total: number }>;
  settings: Record<string, unknown>;
}) {
  const pdf = await PDFDocument.create();
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const accent = colorParts(safeColor(input.settings.accent_color));
  const primary = rgb(accent.r, accent.g, accent.b);
  const muted = rgb(0.38, 0.42, 0.49);
  const dark = rgb(0.10, 0.14, 0.21);
  const pale = rgb(0.95, 0.97, 0.99);
  const pageSize: [number, number] = [595.28, 841.89];
  const margin = 48;
  let page = pdf.addPage(pageSize);
  let y = pageSize[1] - 54;

  const addPage = () => {
    page = pdf.addPage(pageSize);
    y = pageSize[1] - 54;
  };
  const line = (x1: number, y1: number, x2: number, y2: number, color = muted, thickness = 0.7) =>
    page.drawLine({ start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, color, thickness });
  const text = (value: unknown, x: number, top: number, size = 10, font = regular, color = dark) => {
    const str = String(value ?? "");
    page.drawText(str, { x, y: top - size, size, font, color, maxWidth: pageSize[0] - margin * 2 });
  };
  const ensure = (height: number) => {
    if (y - height < 82) addPage();
  };

  page.drawRectangle({ x: 0, y: pageSize[1] - 12, width: pageSize[0], height: 12, color: primary });
  let logoWidth = 0;
  const logoUrl = String(input.settings.logo_url || "");
  if (/^https:\/\//i.test(logoUrl)) {
    try {
      const parsed = new URL(logoUrl);
      const host = parsed.hostname.toLowerCase();
      const privateHost = host === "localhost" || host.endsWith(".local") ||
        host === "127.0.0.1" || host === "::1" || host.endsWith(".internal") ||
        /^(10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host);
      if (!privateHost) {
        const response = await fetch(logoUrl, { signal: AbortSignal.timeout(4000) });
        const contentType = response.headers.get("content-type") || "";
        const declaredSize = Number(response.headers.get("content-length") || 0);
        if (response.ok && declaredSize > 0 && declaredSize <= 1024 * 1024 &&
            (contentType.includes("image/png") || contentType.includes("image/jpeg"))) {
          const bytes = new Uint8Array(await response.arrayBuffer());
          if (bytes.byteLength <= 1024 * 1024) {
            const image = contentType.includes("image/png")
              ? await pdf.embedPng(bytes)
              : await pdf.embedJpg(bytes);
            const scale = Math.min(58 / image.width, 42 / image.height, 1);
            const width = image.width * scale;
            const height = image.height * scale;
            page.drawImage(image, { x: margin, y: y - height + 8, width, height });
            logoWidth = width + 12;
          }
        }
      }
    } catch (logoError) {
      console.warn("Business logo could not be embedded in document PDF.");
    }
  }
  text(input.businessName || "FundiFlow Business", margin + logoWidth, y, 18, bold, primary);
  y -= 26;
  const contact = [
    input.settings.show_business_phone !== false ? input.businessPhone : "",
    input.settings.show_business_email !== false ? input.businessEmail : "",
  ].filter(Boolean).join("  •  ");
  text(contact || "Business contact", margin, y, 9, regular, muted);
  y -= 38;
  text(input.type.toUpperCase(), margin, y, 10, bold, primary);
  text(input.number || "Document", 360, y - 2, 15, bold, dark);
  y -= 32;
  line(margin, y, pageSize[0] - margin, y, primary, 1.2);
  y -= 28;

  text("BILL TO", margin, y, 8, bold, muted);
  text("DOCUMENT DETAILS", 340, y, 8, bold, muted);
  y -= 18;
  text(input.customerName || "Customer", margin, y, 12, bold, dark);
  text(input.type === "invoice" ? `Due: ${input.dueDate || "Not specified"}` : `Valid until: ${input.validUntil || "Not specified"}`, 340, y, 9, regular, dark);
  y -= 16;
  text(input.customerEmail || "", margin, y, 9, regular, muted);
  text(`Issued: ${new Date().toLocaleDateString("en-KE")}`, 340, y, 9, regular, muted);
  y -= 32;

  text(input.title || (input.type === "invoice" ? "Invoice" : "Quotation"), margin, y, 13, bold, dark);
  y -= 19;
  if (input.description) {
    text(input.description.slice(0, 220), margin, y, 9, regular, muted);
    y -= 26;
  }

  page.drawRectangle({ x: margin, y: y - 18, width: pageSize[0] - margin * 2, height: 24, color: pale });
  text("DESCRIPTION", margin + 8, y, 8, bold, muted);
  text("QTY", 350, y, 8, bold, muted);
  text("UNIT", 405, y, 8, bold, muted);
  text("TOTAL", 493, y, 8, bold, muted);
  y -= 31;

  for (const item of input.items) {
    ensure(30);
    const name = item.name || item.description || "Work item";
    text(name.slice(0, 56), margin + 8, y, 9, bold, dark);
    if (item.description && item.description !== name) {
      text(item.description.slice(0, 65), margin + 8, y - 12, 7, regular, muted);
    }
    text(String(item.quantity || 1), 350, y, 8, regular, dark);
    text(money(item.unitPrice, input.currency), 405, y, 7, regular, dark);
    text(money(item.total, input.currency), 493, y, 7, bold, dark);
    y -= 30;
    line(margin, y + 8, pageSize[0] - margin, y + 8, pale, 0.5);
  }

  ensure(100);
  y -= 10;
  const totalLabel = input.type === "invoice" ? "INVOICE TOTAL" : "QUOTATION TOTAL";
  text(totalLabel, 350, y, 9, bold, muted);
  text(money(input.amount, input.currency), 450, y - 18, 14, bold, primary);
  y -= 42;
  if (input.type === "invoice") {
    text(`Paid: ${money(input.paid, input.currency)}`, 350, y, 9, regular, muted);
    text(`Balance: ${money(Math.max(0, input.amount - input.paid), input.currency)}`, 350, y - 15, 9, bold, dark);
    y -= 38;
  }
  if (input.paymentTerms) {
    ensure(42);
    text("PAYMENT TERMS", margin, y, 8, bold, muted);
    y -= 15;
    text(input.paymentTerms.slice(0, 200), margin, y, 9, regular, dark);
    y -= 28;
  }
  if (input.notes) {
    ensure(42);
    text("NOTES", margin, y, 8, bold, muted);
    y -= 15;
    text(input.notes.slice(0, 240), margin, y, 9, regular, dark);
    y -= 28;
  }

  const footer = String(input.settings.footer_text || "Thank you for choosing our business.").slice(0, 160);
  for (const p of pdf.getPages()) {
    p.drawLine({ start: { x: margin, y: 54 }, end: { x: pageSize[0] - margin, y: 54 }, color: pale, thickness: 0.8 });
    p.drawText(footer, { x: margin, y: 36, size: 8, font: regular, color: muted, maxWidth: pageSize[0] - margin * 2 });
    p.drawText("Powered by FundiFlow", { x: pageSize[0] - 155, y: 20, size: 7, font: regular, color: muted });
  }
  return await pdf.save();
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return respond({ success: false, error: "Method not allowed." }, 405);

  const apiKey = Deno.env.get("RESEND_API_KEY");
  const fromEmail = Deno.env.get("FUNDIFLOW_FROM_EMAIL");
  if (!apiKey || !fromEmail) {
    return respond({
      success: false,
      error: "Email delivery is not configured yet. FundiFlow needs its verified sending address and Resend API key.",
      setup_required: ["RESEND_API_KEY", "FUNDIFLOW_FROM_EMAIL"],
    }, 503);
  }

  const authHeader = req.headers.get("Authorization") || "";
  if (!authHeader.startsWith("Bearer ")) return respond({ success: false, error: "Please sign in first." }, 401);

  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const token = authHeader.slice(7);
    const userClient = createClient(url, anonKey, { global: { headers: { Authorization: authHeader } } });
    const { data: userData, error: userError } = await userClient.auth.getUser(token);
    if (userError || !userData.user) return respond({ success: false, error: "Your sign-in session is invalid." }, 401);

    const body = await req.json();
    const type = body.document_type;
    const documentId = String(body.document_id || "");
    const recipient = String(body.recipient_email || "").trim().toLowerCase();
    if (!["quotation", "invoice"].includes(type) || !documentId || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) {
      return respond({ success: false, error: "Choose a valid document and recipient email address." }, 400);
    }

    const admin = createClient(url, serviceKey, { auth: { persistSession: false } });
    const { data: business, error: businessError } = await admin
      .from("businesses").select("id, owner_id, business_name, phone, email, document_settings")
      .eq("owner_id", userData.user.id).maybeSingle();
    if (businessError || !business) return respond({ success: false, error: "Business workspace not found." }, 404);

    const { data: subscription, error: subscriptionError } = await admin
      .from("business_subscriptions").select("plan,status,is_lifetime,current_period_end")
      .eq("business_id", business.id).maybeSingle();
    if (subscriptionError) throw subscriptionError;
    const plan = String(subscription?.plan || "free").toLowerCase();
    const status = String(subscription?.status || "").toLowerCase();
    const lifetime = subscription?.is_lifetime === true;
    const periodCurrent = !subscription?.current_period_end || new Date(subscription.current_period_end).getTime() > Date.now();
    if (!(lifetime || (["starter", "growth", "business"].includes(plan) &&
      ["active", "trialing"].includes(status) && periodCurrent))) {
      return respond({ success: false, error: "Email delivery requires an active Starter, Growth or Business subscription." }, 403);
    }

    const table = type === "quotation" ? "quotations" : "invoices";
    const { data: document, error: documentError } = await admin.from(table).select("*")
      .eq("id", documentId).eq("business_id", business.id).maybeSingle();
    if (documentError || !document) return respond({ success: false, error: "Document not found in this business workspace." }, 404);

    const { data: customer, error: customerError } = await admin.from("customers").select("id,name,email")
      .eq("id", document.customer_id).eq("business_id", business.id).maybeSingle();
    if (customerError || !customer) return respond({ success: false, error: "Customer not found." }, 404);

    let items: Array<{ name: string; description: string; quantity: number; unitPrice: number; total: number }> = [];
    if (type === "quotation") {
      const { data: itemRows, error: itemsError } = await admin.from("quotation_items").select("*").eq("quotation_id", document.id);
      if (itemsError) throw itemsError;
      items = (itemRows || []).map((item) => ({
        name: item.item_name || item.description || "Work item",
        description: item.description || "",
        quantity: Number(item.quantity || 1),
        unitPrice: Number(item.unit_price || 0),
        total: Number(item.line_total || 0),
      }));
    } else {
      items = [{
        name: document.title || "Work supplied",
        description: document.notes || "",
        quantity: 1,
        unitPrice: Number(document.amount || 0),
        total: Number(document.amount || 0),
      }];
    }

    const settings = business.document_settings || {};
    const amount = Number(document.amount || 0);
    const number = type === "quotation" ? document.quotation_number : document.invoice_number;
    const title = document.title || (type === "quotation" ? "Quotation" : "Invoice");
    const subject = String(body.subject || `${type === "quotation" ? "Quotation" : "Invoice"} ${number || ""} from ${business.business_name}`).slice(0, 180);
    const pdfBytes = await makePdf({
      type, number: number || "", title, description: document.description || "",
      businessName: business.business_name || "FundiFlow Business",
      businessPhone: business.phone || "", businessEmail: business.email || "",
      customerName: customer.name || "Customer", customerEmail: recipient,
      currency: "KES", amount, paid: Number(document.amount_paid || 0),
      dueDate: document.due_date || "", validUntil: document.valid_until || "",
      paymentTerms: document.payment_terms || "", notes: document.notes || "",
      items, settings,
    });
    const attachment = base64(pdfBytes);
    const html = `<div style="font-family:Arial,sans-serif;color:#172033;line-height:1.6"><h2 style="color:${safeColor(settings.accent_color)}">${escapeHtml(type === "quotation" ? "Your quotation" : "Your invoice")}</h2><p>Hello ${escapeHtml(customer.name)},</p><p>Please find your ${type} <strong>${escapeHtml(number || "")}</strong> from <strong>${escapeHtml(business.business_name)}</strong> attached as a PDF.</p><p>Amount: <strong>${escapeHtml(money(amount))}</strong></p><p>${escapeHtml(settings.footer_text || "Thank you for your business.")}</p></div>`;

    const sendResponse = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: fromEmail,
        to: [recipient],
        ...(business.email ? { reply_to: business.email } : {}),
        subject,
        html,
        attachments: [{ filename: `${type}-${number || "document"}.pdf`, content: attachment }],
      }),
    });
    const sendResult = await sendResponse.json().catch(() => ({}));
    if (!sendResponse.ok) {
      await admin.from("document_email_logs").insert({
        business_id: business.id, document_type: type, document_id: document.id,
        recipient_email: recipient, subject, status: "failed",
        error_message: String(sendResult.message || sendResult.error || "Email provider rejected the message.").slice(0, 500),
      });
      return respond({ success: false, error: sendResult.message || "Email provider could not send this document." }, 502);
    }

    await admin.from("document_email_logs").insert({
      business_id: business.id, document_type: type, document_id: document.id,
      recipient_email: recipient, subject, provider_message_id: sendResult.id || null,
      status: "sent", sent_at: new Date().toISOString(),
    });

    return respond({ success: true, message: `PDF emailed to ${recipient}.`, provider_message_id: sendResult.id || null });
  } catch (error) {
    console.error("Document email failed:", error);
    return respond({ success: false, error: error instanceof Error ? error.message : "Could not send the document email." }, 500);
  }
});
