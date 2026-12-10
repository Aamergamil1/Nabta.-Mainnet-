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
      const { buyer, seller, status, payment_id } = req.query;
      const params = new URLSearchParams();

      if (buyer) params.set("buyer_username", `eq.${buyer}`);
      if (seller) params.set("seller_username", `eq.${seller}`);
      if (status) params.set("status", `eq.${status}`);
      if (payment_id) params.set("payment_id", `eq.${payment_id}`);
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

    // 2) إنشاء طلب ضمان جديد (POST)
    if (req.method === "POST") {
      const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};

      const productName = String(body.product_name || body.name || "").trim();
      if (!productName) {
        return res.status(400).json({
          ok: false,
          error: "product_name is required",
        });
      }

      const rawAmount =
        body.amount_pi !== undefined && body.amount_pi !== null && body.amount_pi !== ""
          ? Number(body.amount_pi)
          : body.price_num !== undefined && body.price_num !== null && body.price_num !== ""
          ? Number(body.price_num)
          : 0;

      const amountPi = Number.isFinite(rawAmount) && rawAmount >= 0 ? rawAmount : 0;
      const qty =
        body.quantity !== undefined && Number(body.quantity) > 0
          ? Number(body.quantity)
          : 1;

      const commissionRate = 0.05;
      const commissionPi = Number((amountPi * commissionRate).toFixed(6));
      const sellerPayoutPi = Number((amountPi - commissionPi).toFixed(6));

      const payload = {
        product_id: body.product_id ?? null,
        product_name: productName,
        category: body.category ? String(body.category).trim() : null,
        quantity: qty,
        amount_pi: amountPi,
        commission_pi: commissionPi,
        seller_payout_pi: sellerPayoutPi,
        buyer_username: String(body.buyer_username || "guest").trim(),
        seller_username: String(body.seller_username || "aamergamil").trim(),
        payment_id: body.payment_id ? String(body.payment_id).trim() : null,
        txid: body.txid ? String(body.txid).trim() : null,
        escrow_code: body.escrow_code ? String(body.escrow_code).trim() : null,
        status: String(body.status || "pending_escrow").trim(),
        notes: body.notes ? String(body.notes).trim() : null,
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
        "notes",
      ];

      const updatePayload = {};
      for (const key of allowedFields) {
        if (body[key] !== undefined) {
          updatePayload[key] = body[key];
        }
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
