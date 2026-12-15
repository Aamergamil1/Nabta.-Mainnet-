import crypto from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || "";
const SUPABASE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  process.env.SUPABASE_ANON_KEY ||
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
  "";

function getSupabase() {
  if (!SUPABASE_URL || !SUPABASE_KEY) {
    throw new Error("Missing SUPABASE_URL or Supabase key environment variables.");
  }
  return createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
}

function generateOrderCode(id) {
  const shortId = String(id || "").replace(/-/g, "").slice(0, 8).toUpperCase();
  return `ORD-${shortId || crypto.randomBytes(4).toString("hex").toUpperCase()}`;
}

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");

  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method !== "GET" && req.method !== "POST") {
    return res.status(405).json({ success: false, error: "Method not allowed." });
  }

  try {
    const body =
      req.method === "GET"
        ? (req.query || {})
        : typeof req.body === "string"
        ? JSON.parse(req.body || "{}")
        : (req.body || {});

    const lookupValue = String(body.order_code || body.payment_id || body.id || "").trim();
    if (!lookupValue) {
      return res.status(400).json({ success: false, error: "id or order_code or payment_id is required." });
    }

    const supabase = getSupabase();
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

    const status = String(order.status || "").toLowerCase();
    if (["released", "completed", "cancelled", "refunded"].includes(status) || order.qr_used === true) {
      return res.status(409).json({
        success: false,
        error: "QR code is no longer active for this order.",
        status: order.status
      });
    }

    let orderCode = order.order_code || generateOrderCode(order.id);
    let qrToken = order.qr_token || crypto.randomUUID();

    if (!order.order_code || !order.qr_token) {
      const { data: updated, error: updateErr } = await supabase
        .from("escrow_orders")
        .update({
          order_code: orderCode,
          qr_token: qrToken,
          qr_used: false,
          updated_at: new Date().toISOString()
        })
        .eq("id", order.id)
        .select()
        .single();

      if (updateErr) {
        return res.status(500).json({ success: false, error: updateErr.message });
      }
      order = updated;
      orderCode = updated.order_code;
      qrToken = updated.qr_token;
    }

    const qrPayload = JSON.stringify({
      app: "nabta_afro",
      order_code: orderCode,
      qr_token: qrToken
    });

    return res.status(200).json({
      success: true,
      order_id: order.id,
      order_code: orderCode,
      qr_token: qrToken,
      qr_payload: qrPayload,
      gross_amount: Number(order.gross_amount ?? 0) || 0,
      status: order.status
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      error: err?.message || "Failed to generate order QR."
    });
  }
}
