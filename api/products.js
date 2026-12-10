export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS");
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

  const tableEndpoint = `${supabaseUrl}/rest/v1/products`;

  // دالة مساعدة لتنفيذ الطلب وحذف أي عمود غير موجود في جدول Supabase تلقائياً وإعادة المحاولة
  async function sendWithColumnFallback(url, method, initialPayload) {
    let payload = initialPayload ? { ...initialPayload } : null;
    let lastResponse = null;
    let lastData = null;

    for (let attempt = 0; attempt < 15; attempt++) {
      const options = { method, headers };
      if (payload && method !== "GET" && method !== "DELETE") {
        options.body = JSON.stringify(payload);
      }

      lastResponse = await fetch(url, options);
      lastData = await lastResponse.json().catch(() => ({}));

      if (lastResponse.ok) {
        return { response: lastResponse, data: lastData, payload };
      }

      const errMsg = String(lastData?.message || lastData?.details || "");
      const match = errMsg.match(/Could not find the '([^']+)' column/i);
      if (match && match[1] && payload && Object.prototype.hasOwnProperty.call(payload, match[1])) {
        delete payload[match[1]];
        continue;
      }

      break;
    }

    return { response: lastResponse, data: lastData, payload };
  }

  try {
    // 1) جلب المنتجات (GET)
    if (req.method === "GET") {
      const { category, chip, seller, all } = req.query;
      const params = new URLSearchParams();

      if (all !== "true") {
        params.set("is_active", "eq.true");
      }
      if (category && category !== "all" && category !== "الكل") {
        params.set("category", `eq.${category}`);
      }
      if (chip && chip !== "all" && chip !== "الكل") {
        params.set("chip", `eq.${chip}`);
      }
      if (seller) {
        params.set("seller_username", `eq.${seller}`);
      }
      params.set("order", "created_at.desc");

      let url = `${tableEndpoint}?${params.toString()}`;
      let response = await fetch(url, { method: "GET", headers });
      let data = await response.json().catch(() => ({}));

      // في حال لم يكن عمود is_active أو created_at موجوداً، نجرب جلب الجدول مباشرة كاحتياطي
      if (!response.ok) {
        const fallbackUrl = `${tableEndpoint}?select=*`;
        response = await fetch(fallbackUrl, { method: "GET", headers });
        data = await response.json().catch(() => ({}));
      }

      if (!response.ok) {
        return res.status(response.status).json({
          ok: false,
          error: data.message || "Failed to fetch products",
          details: data,
        });
      }

      return res.status(200).json({
        ok: true,
        products: Array.isArray(data) ? data : [],
      });
    }

    // 2) إضافة منتج جديد (POST)
    if (req.method === "POST") {
      const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};

      const name = String(body.name || "").trim();
      if (!name) {
        return res.status(400).json({
          ok: false,
          error: "Product name is required",
        });
      }

      const rawPrice =
        body.price_num !== undefined && body.price_num !== null && body.price_num !== ""
          ? Number(body.price_num)
          : body.price !== undefined && body.price !== null && body.price !== ""
          ? Number(body.price)
          : 0;

      const priceNum = Number.isFinite(rawPrice) && rawPrice >= 0 ? rawPrice : 0;
      const priceText = String(body.price_text || "").trim() || `${priceNum} π`;

      let imagesArray = [];
      if (Array.isArray(body.images)) {
        imagesArray = body.images.filter(Boolean);
      } else if (typeof body.images === "string" && body.images.trim()) {
        try {
          const parsed = JSON.parse(body.images);
          if (Array.isArray(parsed)) imagesArray = parsed.filter(Boolean);
        } catch {
          imagesArray = [body.images.trim()];
        }
      }

      const photoUrl =
        String(body.photo_url || "").trim() ||
        (imagesArray.length > 0 ? imagesArray[0] : null);

      if (photoUrl && imagesArray.length === 0) {
        imagesArray = [photoUrl];
      }

      const payload = {
        name,
        category: body.category ? String(body.category).trim() : null,
        chip: body.chip ? String(body.chip).trim() : null,
        qty_label: String(body.qty_label || "1 وحدة").trim(),
        price_num: priceNum,
        price_text: priceText,
        price: priceNum,
        location: body.location ? String(body.location).trim() : null,
        description: body.description ? String(body.description).trim() : null,
        photo_url: photoUrl,
        images: imagesArray,
        seller_username: String(body.seller_username || "aamergamil").trim(),
        is_active: body.is_active !== undefined ? Boolean(body.is_active) : true,
      };

      const { response, data } = await sendWithColumnFallback(tableEndpoint, "POST", payload);

      if (!response || !response.ok) {
        return res.status(response?.status || 500).json({
          ok: false,
          error: data?.message || "Failed to insert product",
          details: data,
        });
      }

      const created = Array.isArray(data) ? data[0] : data;
      return res.status(201).json({
        ok: true,
        product: created,
      });
    }

    // 3) تعديل منتج أو تعطيله (PATCH)
    if (req.method === "PATCH") {
      const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};
      const id = body.id || req.query.id;

      if (!id) {
        return res.status(400).json({
          ok: false,
          error: "Product id is required for update",
        });
      }

      const allowedFields = [
        "name",
        "category",
        "chip",
        "qty_label",
        "price_num",
        "price_text",
        "price",
        "location",
        "description",
        "photo_url",
        "images",
        "seller_username",
        "is_active",
      ];

      const updatePayload = {};
      for (const key of allowedFields) {
        if (body[key] !== undefined) {
          updatePayload[key] = body[key];
        }
      }

      if (updatePayload.price_num !== undefined) {
        const num = Number(updatePayload.price_num) || 0;
        updatePayload.price_num = num;
        if (!updatePayload.price_text) {
          updatePayload.price_text = `${num} π`;
        }
        if (updatePayload.price === undefined) {
          updatePayload.price = num;
        }
      }

      const url = `${tableEndpoint}?id=eq.${encodeURIComponent(id)}`;
      const { response, data } = await sendWithColumnFallback(url, "PATCH", updatePayload);

      if (!response || !response.ok) {
        return res.status(response?.status || 500).json({
          ok: false,
          error: data?.message || "Failed to update product",
          details: data,
        });
      }

      const updated = Array.isArray(data) ? data[0] : data;
      return res.status(200).json({
        ok: true,
        product: updated,
      });
    }

    // 4) حذف منتج (DELETE)
    if (req.method === "DELETE") {
      const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};
      const id = body.id || req.query.id;

      if (!id) {
        return res.status(400).json({
          ok: false,
          error: "Product id is required for deletion",
        });
      }

      const url = `${tableEndpoint}?id=eq.${encodeURIComponent(id)}`;
      const response = await fetch(url, {
        method: "DELETE",
        headers,
      });

      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        return res.status(response.status).json({
          ok: false,
          error: data.message || "Failed to delete product",
          details: data,
        });
      }

      return res.status(200).json({
        ok: true,
        deletedId: id,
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
