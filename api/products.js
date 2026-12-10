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

      const url = `${supabaseUrl}/rest/v1/products?${params.toString()}`;
      const response = await fetch(url, { method: "GET", headers });
      const data = await response.json();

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
      const priceText =
        String(body.price_text || "").trim() || `${priceNum} π`;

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
        location: body.location ? String(body.location).trim() : null,
        description: body.description ? String(body.description).trim() : null,
        photo_url: photoUrl,
        images: imagesArray,
        seller_username: String(body.seller_username || "aamergamil").trim(),
        is_active: body.is_active !== undefined ? Boolean(body.is_active) : true,
      };

      const url = `${supabaseUrl}/rest/v1/products`;
      const response = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
      });

      const data = await response.json();

      if (!response.ok) {
        return res.status(response.status).json({
          ok: false,
          error: data.message || "Failed to insert product",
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

      if (updatePayload.price_num !== undefined && !updatePayload.price_text) {
        const num = Number(updatePayload.price_num) || 0;
        updatePayload.price_num = num;
        updatePayload.price_text = `${num} π`;
      }

      const url = `${supabaseUrl}/rest/v1/products?id=eq.${encodeURIComponent(id)}`;
      const response = await fetch(url, {
        method: "PATCH",
        headers,
        body: JSON.stringify(updatePayload),
      });

      const data = await response.json();

      if (!response.ok) {
        return res.status(response.status).json({
          ok: false,
          error: data.message || "Failed to update product",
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
      const id = req.query.id || body.id;

      if (!id) {
        return res.status(400).json({
          ok: false,
          error: "Product id is required for deletion",
        });
      }

      const url = `${supabaseUrl}/rest/v1/products?id=eq.${encodeURIComponent(id)}`;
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
