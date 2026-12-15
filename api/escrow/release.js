import { createClient } from "@supabase/supabase-js";

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || "";
const SUPABASE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  process.env.SUPABASE_ANON_KEY ||
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
  "";

const DEFAULT_FEE_RATE = 0.05;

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
    const lookupValue = String(body.order_code || body.payment_id || body.id || "").trim();
    const qrToken = String(body.qr_token || "").trim();

    if (!lookupValue) {
      return res.status(400).json({ success: false, error: "order_code or payment_id or id is required." });
    }

    const supabase = getSupabase();

    // البحث في escrow_orders عبر id أو order_code أو payment_id
    let order = null;
    let fetchErr = null;

    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(lookupValue);
    if (isUuid) {
      const r = await supabase.from("escrow_orders").select("*").eq("id", lookupValue).maybeSingle();
      order = r.data;
      fetchErr = r.error;
    } else if (/^\d+$/.test(lookupValue)) {
      const r = await supabase.from("escrow_orders").select("*").eq("id", Number(lookupValue)).maybeSingle();
      order = r.data;
      fetchErr = r.error;
    }

    if (!order && !fetchErr) {
      const rCode = await supabase.from("escrow_orders").select("*").eq("order_code", lookupValue).maybeSingle();
      order = rCode.data;
      fetchErr = rCode.error;
    }

    if (!order && !fetchErr) {
      const rPay = await supabase.from("escrow_orders").select("*").eq("payment_id", lookupValue).maybeSingle();
      order = rPay.data;
      fetchErr = rPay.error;
    }

    if (fetchErr) {
      return res.status(500).json({ success: false, error: fetchErr.message });
    }
    if (!order) {
      return res.status(404).json({ success: false, error: "Escrow order not found." });
    }

    const currentStatus = String(order.status || "").toLowerCase();
    if (["released", "completed", "cancelled", "refunded"].includes(currentStatus)) {
      return res.status(409).json({ success: false, error: `Escrow order is already ${currentStatus}.` });
    }

    if (order.qr_used === true) {
      return res.status(409).json({ success: false, error: "QR token has already been used." });
    }

    if (order.qr_token && qrToken && String(order.qr_token) !== qrToken) {
      return res.status(403).json({ success: false, error: "Invalid QR token." });
    }

    const grossAmount = Number(order.gross_amount ?? 0) || 0;
    const feeRate = Number(order.fee_rate ?? DEFAULT_FEE_RATE) || DEFAULT_FEE_RATE;
    const platformFee = Number((grossAmount * feeRate).toFixed(8));
    const sellerPayout = Number((grossAmount - platformFee).toFixed(8));
    const nowIso = new Date().toISOString();

    const updatePayload = {
      status: "released",
      released_at: nowIso,
      updated_at: nowIso,
      fee_rate: feeRate,
      platform_fee: platformFee,
      seller_payout: sellerPayout
    };

    if ("qr_used" in order) {
      updatePayload.qr_used = true;
      updatePayload.qr_used_at = nowIso;
    }

    let updateQuery = supabase.from("escrow_orders").update(updatePayload).eq("id", order.id);
    if ("qr_used" in order) {
      updateQuery = updateQuery.eq("qr_used", false);
    }

    const { data: updated, error: updateErr } = await updateQuery.select().single();

    if (updateErr) {
      return res.status(500).json({ success: false, error: updateErr.message });
    }

    return res.status(200).json({
      success: true,
      order: updated,
      summary: {
        gross_amount: grossAmount,
        fee_rate: feeRate,
        platform_fee: platformFee,
        seller_payout: sellerPayout
      }
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      error: err?.message || "Failed to release escrow order."
    });
  }
}
