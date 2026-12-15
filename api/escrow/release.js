import { createClient } from "@supabase/supabase-js";

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || "";
const SUPABASE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  process.env.SUPABASE_ANON_KEY ||
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
  "";

const COMMISSION_RATE = 0.05;

function getSupabase() {
  if (!SUPABASE_URL || !SUPABASE_KEY) {
    throw new Error("Missing SUPABASE_URL or Supabase key environment variables.");
  }
  return createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
}

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");

  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method !== "POST") {
    return res.status(405).json({ success: false, error: "Method not allowed." });
  }

  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const orderCode = String(body.order_code || body.id || "").trim();
    const qrToken = String(body.qr_token || "").trim();

    if (!orderCode) {
      return res.status(400).json({ success: false, error: "order_code is required." });
    }

    const supabase = getSupabase();

    // البحث عن الطلب إما بالـ id أو order_code
    let query = supabase.from("orders").select("*");
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(orderCode);
    query = isUuid ? query.eq("id", orderCode) : query.eq("order_code", orderCode);

    let { data: order, error: fetchErr } = await query.maybeSingle();
    if (!order && !isUuid && /^\d+$/.test(orderCode)) {
      const byNum = await supabase.from("orders").select("*").eq("id", Number(orderCode)).maybeSingle();
      order = byNum.data;
      fetchErr = byNum.error;
    }

    if (fetchErr) {
      return res.status(500).json({ success: false, error: fetchErr.message });
    }
    if (!order) {
      return res.status(404).json({ success: false, error: "Order not found." });
    }

    const currentStatus = String(order.status || "").toLowerCase();
    if (["released", "completed", "cancelled", "refunded"].includes(currentStatus)) {
      return res.status(409).json({ success: false, error: `Order is already ${currentStatus}.` });
    }

    if (order.qr_used === true) {
      return res.status(409).json({ success: false, error: "QR token has already been used." });
    }

    if (order.qr_token && qrToken && String(order.qr_token) !== qrToken) {
      return res.status(403).json({ success: false, error: "Invalid QR token." });
    }

    const grossAmount = Number(order.amount_pi ?? order.amount ?? 0) || 0;
    const commissionAmount = Number((grossAmount * COMMISSION_RATE).toFixed(8));
    const merchantPayout = Number((grossAmount - commissionAmount).toFixed(8));
    const nowIso = new Date().toISOString();

    const { data: updated, error: updateErr } = await supabase
      .from("orders")
      .update({
        status: "released",
        qr_used: true,
        qr_used_at: nowIso,
        released_at: nowIso,
        commission_rate: COMMISSION_RATE,
        commission_amount: commissionAmount,
        merchant_payout: merchantPayout
      })
      .eq("id", order.id)
      .eq("qr_used", false)
      .select()
      .single();

    if (updateErr) {
      return res.status(500).json({ success: false, error: updateErr.message });
    }

    return res.status(200).json({
      success: true,
      order: updated,
      summary: {
        gross_amount: grossAmount,
        commission_rate: COMMISSION_RATE,
        commission_amount: commissionAmount,
        merchant_payout: merchantPayout
      }
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      error: err?.message || "Failed to release escrow."
    });
  }
                                   }
