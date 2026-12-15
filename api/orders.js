import crypto from "node:crypto";

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY;

  if (!supabaseUrl || !supabaseKey) {
    return res.status(500).json({
      ok: false,
      error: "Missing SUPABASE_URL or Supabase API key in environment variables",
    });
  }

  const headers = {
    apikey: supabaseKey,
    Authorization: `Bearer ${supabaseKey}`,
    "Content-Type": "application/json",
    Prefer: "return=representation",
  };

  const tableEndpoint = `${supabaseUrl}/rest/v1/escrow_orders`;

  try {
    // 1) جلب طلبات الضمان (GET)
    if (req.method === "GET") {
      const { buyer, seller, status, payment_id, escrow_code, order_code } = req.query;
      const params = new URLSearchParams();

      if (buyer) params.set("buyer_username", `eq.${buyer}`);
      if (seller) params.set("seller_username", `eq.${seller}`);
      if (status) params.set("status", `eq.${status}`);
      if (payment_id) params.set("payment_id", `eq.${payment_id}`);
      if (escrow_code) params.set("escrow_code", `eq.${escrow_code}`);
      if (order_code) params.set("order_code", `eq.${order_code}`);
      params.set("order", "created_at.desc");

      const queryString = params.toString();
      const url = queryString ? `${tableEndpoint}?${queryString}` : tableEndpoint;
      const response = await fetch(url, { method: "GET", headers });
      const data = await response.json();

      if (!response.ok) {
        return res.status(response.status).json({
          ok: false,
          error: data.message || "Failed to fetch escrow_orders",
          details: data,
        });
      }

      return res.status(200).json({
        ok: true,
        orders: Array.isArray(data) ? data : [],
      });
    }

    // 2) إنشاء طلب ضمان جديد وتوليد الكود ورمز التحقق آلياً (POST)
    if (req.method === "POST") {
      const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};

      const itemTitle = String(body.item_title || body.product_name || body.name || "").trim();
      if (!itemTitle) {
        return res.status(400).json({
          ok: false,
          error: "item_title or product_name is required",
        });
      }

      const rawAmount =
        body.gross_amount !== undefined && body.gross_amount !== null && body.gross_amount !== ""
          ? Number(body.gross_amount)
          : body.amount_pi !== undefined && body.amount_pi !== null && body.amount_pi !== ""
          ? Number(body.amount_pi)
          : body.price_num !== undefined && body.price_num !== null && body.price_num !== ""
          ? Number(body.price_num)
          : 0;

      const grossAmount = Number.isFinite(rawAmount) && rawAmount >= 0 ? rawAmount : 0;
      const feeRate = 0.05;
      const platformFee = Number((grossAmount * feeRate).toFixed(8));
      const sellerPayout = Number((grossAmount - platformFee).toFixed(8));

      const randomSuffix = crypto.randomBytes(2).toString("hex").toUpperCase();
      const autoEscrowCode =
        body.escrow_code && String(body.escrow_code).trim()
          ? String(body.escrow_code).trim()
          : `ESC-${Date.now().toString(36).toUpperCase()}-${randomSuffix}`;

      const autoOrderCode =
        body.order_code && String(body.order_code).trim()
          ? String(body.order_code).trim()
          : `ORD-${Date.now().toString(36).toUpperCase()}-${randomSuffix}`;

      const qrToken = crypto.randomUUID();
      const quantity = body.quantity !== undefined && Number(body.quantity) > 0 ? Number(body.quantity) : 1;

      const payload = {
        item_id: body.item_id ?? body.product_id ?? null,
        item_title: itemTitle,
        gross_amount: grossAmount,
        fee_rate: feeRate,
        platform_fee: platformFee,
        seller_payout: sellerPayout,
        buyer_username: String(body.buyer_username || "guest").trim(),
        seller_username: String(body.seller_username || "aamergamil").trim(),
        payment_id: body.payment_id ? String(body.payment_id).trim() : null,
        txid: body.txid ? String(body.txid).trim() : null,
        escrow_code: autoEscrowCode,
        order_code: autoOrderCode,
        qr_token: qrToken,
        qr_used: false,
        status: String(body.status || "escrow_hold").trim(),
        metadata: {
          ...(body.metadata && typeof body.metadata === "object" ? body.metadata : {}),
          qr_token: qrToken,
          qr_used: false,
          order_code: autoOrderCode,
          quantity,
          category: body.category ? String(body.category).trim() : null,
          notes: body.notes ? String(body.notes).trim() : null,
        },
      };

      const response = await fetch(tableEndpoint, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
      });

      const data = await response.json();

      if (!response.ok) {
        return res.status(response.status).json({
          ok: false,
          error: data.message || "Failed to insert into escrow_orders",
          details: data,
        });
      }

      const created = Array.isArray(data) ? data[0] : data;
      return res.status(201).json({
        ok: true,
        order: created,
        escrow_code: autoEscrowCode,
        order_code: autoOrderCode,
        qr_token: qrToken,
        qr_payload: JSON.stringify({
          escrow_code: autoEscrowCode,
          order_code: autoOrderCode,
          qr_token: qrToken,
        }),
      });
    }

    // 3) تحديث حالة طلب الضمان (PATCH)
    if (req.method === "PATCH") {
      const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};
      const id = body.id || req.query.id;

      if (!id) {
        return res.status(400).json({
          ok: false,
          error: "Order id is required for update",
        });
      }

      const allowedFields = [
        "status",
        "payment_id",
        "txid",
        "escrow_code",
        "order_code",
        "qr_used",
        "released_at",
        "dispute_status",
        "dispute_resolution",
        "resolution_note",
        "admin_resolution_note",
        "resolved_at",
        "resolved_by",
        "metadata",
      ];

      const updatePayload = {
        updated_at: new Date().toISOString(),
      };

      for (const key of allowedFields) {
        if (body[key] !== undefined) {
          updatePayload[key] = body[key];
        }
      }

      if (updatePayload.status === "released" && !updatePayload.released_at) {
        updatePayload.released_at = new Date().toISOString();
      }

      const url = `${tableEndpoint}?id=eq.${encodeURIComponent(id)}`;
      const response = await fetch(url, {
        method: "PATCH",
        headers,
        body: JSON.stringify(updatePayload),
      });

      const data = await response.json();

      if (!response.ok) {
        return res.status(response.status).json({
          ok: false,
          error: data.message || "Failed to update escrow_orders",
          details: data,
        });
      }

      const updated = Array.isArray(data) ? data[0] : data;
      return res.status(200).json({
        ok: true,
        order: updated,
      });
    }

    return res.status(405).json({
      ok: false,
      error: "Method not allowed",
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: err.message || "Unexpected server error",
    });
  }
}
