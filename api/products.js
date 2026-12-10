export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, x-admin-username");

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

  function normalizeHandle(val) {
    return String(val ?? "")
      .trim()
      .replace(/^@+/, "")
      .toLowerCase();
  }

  // دالة مساعدة لتنفيذ الطلب وحذف أي عمود غير موجود في جدول Supabase تلقائياً وإعادة المحاولة
  async function sendWithColumnFallback(url, method, initialPayload) {
    let payload = initialPayload ? { ...initialPayload } : null;
    let lastResponse = null;
    let lastData = null;

    for (let attempt = 0; attempt < 20; attempt++) {
      const options = { method, headers };
      if (payload && method !== "GET" && method !== "DELETE") {
        options.body = JSON.stringify(payload);
      }

      lastResponse = await fetch(url, options);
      lastData = await lastResponse.json().catch(() => ({}));

      if (lastResponse.ok) {
        return { response: lastResponse, data: lastData, payload };
      }

      const errMsg = String(lastData?.message || lastData?.details || lastData?.hint || "");
      const match =
        errMsg.match(/Could not find the '([^']+)' column/i) ||
        errMsg.match(/column "([^"]+)" of relation "products" does not exist/i) ||
        errMsg.match(/column products\.([a-zA-Z0-9_]+) does not exist/i);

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
      const includeAll = all === "true";
      const params = new URLSearchParams();

      if (category && category !== "all" && category !== "الكل") {
        params.set("category", `eq.${category}`);
      }
      if (chip && chip !== "all" && chip !== "الكل") {
        params.set("chip", `eq.${chip}`);
      }
      if (seller) {
        params.set("seller_username", `eq.${normalizeHandle(seller)}`);
      }
      params.set("order", "created_at.desc");

      let url = `${tableEndpoint}?${params.toString()}`;
      let response = await fetch(url, { method: "GET", headers });
      let data = await response.json().catch(() => ({}));

      // احتياطي في حال عدم وجود عمود created_at
      if (!response.ok) {
        const fallbackParams = new URLSearchParams(params);
        fallbackParams.delete("order");
        const fallbackUrl = `${tableEndpoint}?${fallbackParams.toString()}`;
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

      let rows = Array.isArray(data) ? data : [];

      // للعرض العام (عندما لا يكون all=true): استبعاد غير المعتمد أو المعلق أو المحجوب
      if (!includeAll) {
        rows = rows.filter((row) => {
          if (row.is_active === false || row.is_hidden === true) return false;
          const statusVal = String(
            row.approval_status ?? row.review_status ?? row.moderation_status ?? ""
          )
            .trim()
            .toLowerCase();

          if (["hidden", "blocked", "rejected", "pending_approval", "pending", "review"].includes(statusVal)) {
            return false;
          }
          if (statusVal === "approved" || statusVal === "published" || statusVal === "active") {
            return true;
          }
          if (row.is_approved === true) {
            return true;
          }
          // إذا لم يكن في الجدول عمود approval_status ولا is_approved، نعتمد على is_active !== false
          const hasApprovalField =
            row.approval_status !== undefined ||
            row.review_status !== undefined ||
            row.moderation_status !== undefined ||
            row.is_approved !== undefined;

          return !hasApprovalField && row.is_active !== false;
        });
      }

      return res.status(200).json({
        ok: true,
        products: rows,
      });
    }

    // 2) إضافة منتج جديد (POST) — يبدأ قيد المراجعة ولا يُنشر للعامة قبل الاعتماد
    if (req.method === "POST") {
      const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};

      const name = String(body.name || "").trim();
      if (!name) {
        return res.status(400).json({
          ok: false,
          error: "Product name is required",
        });
      }

      const sellerHandle = normalizeHandle(body.seller_username || "");
      if (!sellerHandle) {
        return res.status(400).json({
          ok: false,
          error: "seller_username is required",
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
        seller_username: sellerHandle,
        store_name: body.store_name ? String(body.store_name).trim() : null,
        approval_status: "pending_approval",
        review_status: "pending_approval",
        is_approved: false,
        is_active: false,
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

    // 3) تعديل منتج أو اعتماده أو حجبه (PATCH)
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
        "store_name",
        "is_active",
        "is_approved",
        "approval_status",
        "review_status",
        "moderation_reason",
      ];

      const updatePayload = {};
      for (const key of allowedFields) {
        if (body[key] !== undefined) {
          updatePayload[key] = body[key];
        }
      }

      if (updatePayload.seller_username) {
        updatePayload.seller_username = normalizeHandle(updatePayload.seller_username);
      }

      const normalizedApproval = String(
        updatePayload.approval_status ?? updatePayload.review_status ?? ""
      )
        .trim()
        .toLowerCase();

      if (normalizedApproval === "approved" || updatePayload.is_approved === true) {
        updatePayload.approval_status = "approved";
        updatePayload.review_status = "approved";
        updatePayload.is_approved = true;
        if (updatePayload.is_active === undefined) {
          updatePayload.is_active = true;
        }
      } else if (["hidden", "blocked", "rejected"].includes(normalizedApproval)) {
        updatePayload.is_approved = false;
        if (updatePayload.is_active === undefined) {
          updatePayload.is_active = false;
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
