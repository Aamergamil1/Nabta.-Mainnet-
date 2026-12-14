export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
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
      success: false,
      error: "Missing SUPABASE_URL or Supabase API key in environment variables",
    });
  }

  const headers = {
    apikey: supabaseKey,
    Authorization: `Bearer ${supabaseKey}`,
    "Content-Type": "application/json",
    Prefer: "return=representation",
  };

  const tableEndpoint = `${supabaseUrl.replace(/\/+$/, "")}/rest/v1/messages`;

  function normalizeHandle(val) {
    return String(val ?? "")
      .trim()
      .replace(/^@+/, "")
      .toLowerCase();
  }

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

      const errMsg = String(
        lastData?.message || lastData?.details || lastData?.hint || ""
      );
      const match =
        errMsg.match(/Could not find the '([^']+)' column/i) ||
        errMsg.match(/column "([^"]+)" of relation "messages" does not exist/i) ||
        errMsg.match(/column messages\.([a-zA-Z0-9_]+) does not exist/i);

      if (
        match &&
        match[1] &&
        payload &&
        Object.prototype.hasOwnProperty.call(payload, match[1])
      ) {
        delete payload[match[1]];
        continue;
      }

      break;
    }

    return { response: lastResponse, data: lastData, payload };
  }

  try {
    // 1) جلب الرسائل (GET) — يدعم (userA + userB) و (inboxUser) و (user + peer)
    if (req.method === "GET") {
      const q = req.query || {};
      const productId = q.productId || q.product_id || "";
      const params = new URLSearchParams();

      params.set("select", "*");
      if (productId) {
        params.set("product_id", `eq.${String(productId)}`);
      }
      params.set("order", "created_at.asc");

      let url = `${tableEndpoint}?${params.toString()}`;
      let response = await fetch(url, { method: "GET", headers });
      let data = await response.json().catch(() => ({}));

      if (!response.ok) {
        const fallbackUrl = `${tableEndpoint}?select=*`;
        response = await fetch(fallbackUrl, { method: "GET", headers });
        data = await response.json().catch(() => ({}));
      }

      if (!response.ok) {
        return res.status(response.status).json({
          ok: false,
          success: false,
          error: data.message || "Failed to fetch messages",
          details: data,
        });
      }

      let rows = Array.isArray(data) ? data : [];

      const userA = normalizeHandle(q.userA || q.user || "");
      const userB = normalizeHandle(q.userB || q.peer || "");
      const inboxUser = normalizeHandle(q.inboxUser || "");

      if (userA && userB) {
        rows = rows.filter((m) => {
          const s = normalizeHandle(m.sender_username);
          const r = normalizeHandle(m.receiver_username ?? m.recipient_username);
          return (s === userA && r === userB) || (s === userB && r === userA);
        });
      } else if (inboxUser) {
        rows = rows.filter((m) => {
          const s = normalizeHandle(m.sender_username);
          const r = normalizeHandle(m.receiver_username ?? m.recipient_username);
          return s === inboxUser || r === inboxUser;
        });
      } else if (userA) {
        rows = rows.filter((m) => {
          const s = normalizeHandle(m.sender_username);
          const r = normalizeHandle(m.receiver_username ?? m.recipient_username);
          return s === userA || r === userA;
        });
      }

      return res.status(200).json({
        ok: true,
        success: true,
        messages: rows,
      });
    }

    // 2) إرسال رسالة جديدة (POST)
    if (req.method === "POST") {
      const body =
        req.body && typeof req.body === "object"
          ? req.body
          : typeof req.body === "string" && req.body.trim()
          ? JSON.parse(req.body)
          : {};

      const sender = normalizeHandle(body.sender_username);
      const receiver = normalizeHandle(
        body.receiver_username ?? body.recipient_username
      );
      const text = String(
        body.message_text ?? body.body ?? body.message ?? body.text ?? ""
      ).trim();

      if (!sender || !receiver || !text) {
        return res.status(400).json({
          ok: false,
          success: false,
          error: "sender_username, receiver_username, and message_text are required",
        });
      }

      const payload = {
        sender_username: sender,
        receiver_username: receiver,
        message_text: text,
        product_id: body.product_id ? String(body.product_id) : null,
        product_name: body.product_name ? String(body.product_name).trim() : null,
      };

      const { response, data } = await sendWithColumnFallback(
        tableEndpoint,
        "POST",
        payload
      );

      if (!response || !response.ok) {
        return res.status(response?.status || 500).json({
          ok: false,
          success: false,
          error: data?.message || "Failed to send message",
          details: data,
        });
      }

      const created = Array.isArray(data) ? data[0] : data;
      return res.status(201).json({
        ok: true,
        success: true,
        message: created,
      });
    }

    return res.status(405).json({
      ok: false,
      success: false,
      error: "Method not allowed",
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      success: false,
      error: err.message || "Unexpected server error",
    });
  }
}
