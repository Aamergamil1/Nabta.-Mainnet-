const HANDLE_RE = /^[a-z0-9_.-]{1,50}$/;
const PI_ME_URL = "https://api.minepi.com/v2/me";
const TOKEN_TTL_MS = 5 * 60 * 1000;
const tokenCache = new Map();

// عند تفعيله (REQUIRE_PI_AUTH=true في متغيرات Vercel) يُرفض أي طلب بدون توكن Pi صالح.
const REQUIRE_PI_AUTH = String(process.env.REQUIRE_PI_AUTH || "").toLowerCase() === "true";

function normalizeHandle(val) {
  return String(val ?? "").trim().replace(/^@+/, "").toLowerCase();
}

function isValidHandle(handle) {
  return HANDLE_RE.test(handle);
}

// الاسم بعد التحقق لا يحتوي إلا على [a-z0-9_.-]، فيكفي تهريب "_" لأنه رمز بدل في LIKE.
function ilikeValue(handle) {
  return encodeURIComponent(handle.replace(/_/g, "\\_"));
}

function getSupabaseConfig() {
  const url =
    process.env.SUPABASE_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    "";
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    "";
  return { url: url.replace(/\/+$/, ""), key };
}

function supabaseHeaders(key) {
  return {
    apikey: key,
    Authorization: `Bearer ${key}`,
    "Content-Type": "application/json",
    Prefer: "return=representation"
  };
}

async function parseJsonBody(req) {
  if (req.body && typeof req.body === "object") {
    return req.body;
  }
  if (typeof req.body === "string" && req.body.trim()) {
    try {
      return JSON.parse(req.body);
    } catch (_) {
      return {};
    }
  }
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch (_) {
    return {};
  }
}

async function verifyPiToken(token) {
  const cached = tokenCache.get(token);
  if (cached && cached.exp > Date.now()) return cached.username;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const r = await fetch(PI_ME_URL, {
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal
    });
    if (!r.ok) return null;
    const data = await r.json().catch(() => ({}));
    const username = normalizeHandle(data?.username || "");
    if (!username) return null;
    if (tokenCache.size > 500) tokenCache.clear();
    tokenCache.set(token, { username, exp: Date.now() + TOKEN_TTL_MS });
    return username;
  } catch (_) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// يرجع { username } عند وجود توكن Pi صالح، و{ username: null } عند غيابه،
// أو { status, error } إذا كان التوثيق مطلوباً ولم يتحقق.
async function identifyCaller(req) {
  const header = String(req.headers?.authorization || "");
  const match = header.match(/^Bearer\s+(.+)$/i);
  const username = match ? await verifyPiToken(match[1].trim()) : null;

  if (!username && REQUIRE_PI_AUTH) {
    return { status: 401, error: "يلزم تسجيل الدخول عبر Pi للوصول إلى الإشعارات." };
  }
  return { username };
}

export default async function handler(req, res) {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");

  const { url, key } = getSupabaseConfig();
  if (!url || !key) {
    return res.status(500).json({
      success: false,
      error: "إعدادات Supabase غير مكتملة على الخادم."
    });
  }

  const method = String(req.method || "GET").toUpperCase();

  try {
    const caller = await identifyCaller(req);
    if (caller.error) {
      return res.status(caller.status).json({ success: false, error: caller.error });
    }

    // 1) جلب إشعارات مستخدم معين
    if (method === "GET") {
      const user = normalizeHandle(
        req.query?.user ||
        req.query?.recipient ||
        req.query?.username ||
        req.headers["x-user-handle"] ||
        ""
      );
      const limitRaw = Number(req.query?.limit || 30);
      const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 100) : 30;

      if (!user) {
        return res.status(400).json({
          success: false,
          error: "اسم المستخدم (user) مطلوب لجلب الإشعارات."
        });
      }
      if (!isValidHandle(user)) {
        return res.status(400).json({
          success: false,
          error: "اسم المستخدم غير صالح."
        });
      }
      if (caller.username && caller.username !== user) {
        return res.status(403).json({
          success: false,
          error: "لا يمكنك قراءة إشعارات مستخدم آخر."
        });
      }

      const endpoint =
        `${url}/rest/v1/notifications` +
        `?recipient_username=ilike.${ilikeValue(user)}` +
        `&order=created_at.desc` +
        `&limit=${limit}`;

      const sbRes = await fetch(endpoint, {
        method: "GET",
        headers: supabaseHeaders(key)
      });

      const rows = await sbRes.json().catch(() => []);
      if (!sbRes.ok) {
        return res.status(sbRes.status || 500).json({
          success: false,
          error: rows?.message || "فشل جلب الإشعارات من قاعدة البيانات."
        });
      }

      const notifications = Array.isArray(rows) ? rows : [];
      const unreadCount = notifications.filter((n) => n && n.is_read === false).length;

      return res.status(200).json({
        success: true,
        notifications,
        unread_count: unreadCount
      });
    }

    // 2) إنشاء إشعار جديد
    if (method === "POST") {
      const body = await parseJsonBody(req);
      const recipient = normalizeHandle(body.recipient_username || body.recipient || "");
      // عند وجود توكن صالح يُعتمد اسم المرسل الموثَّق بدل المُرسل في الطلب.
      const actor = caller.username || normalizeHandle(body.actor_username || body.actor || "");
      const notifType = String(body.notif_type || body.type || "general").trim().slice(0, 40) || "general";
      const title = String(body.title || "").trim().slice(0, 140);
      const msgBody = String(body.body || body.message || "").trim().slice(0, 500);
      const targetTab = String(body.target_tab || "overview").trim().slice(0, 40) || "overview";
      const referenceId = body.reference_id != null ? String(body.reference_id).trim().slice(0, 120) : null;

      if (!recipient || !title || !msgBody) {
        return res.status(400).json({
          success: false,
          error: "الحقول recipient_username و title و body مطلوبة."
        });
      }
      if (!isValidHandle(recipient)) {
        return res.status(400).json({
          success: false,
          error: "اسم المستلم غير صالح."
        });
      }

      const payload = {
        recipient_username: recipient,
        actor_username: actor || null,
        notif_type: notifType,
        title,
        body: msgBody,
        target_tab: targetTab,
        reference_id: referenceId,
        is_read: false
      };

      const sbRes = await fetch(`${url}/rest/v1/notifications`, {
        method: "POST",
        headers: supabaseHeaders(key),
        body: JSON.stringify(payload)
      });

      const created = await sbRes.json().catch(() => []);
      if (!sbRes.ok) {
        return res.status(sbRes.status || 500).json({
          success: false,
          error: created?.message || "تعذر حفظ الإشعار في قاعدة البيانات."
        });
      }

      return res.status(201).json({
        success: true,
        notification: Array.isArray(created) ? created[0] : created
      });
    }

    // 3) تعليم إشعار واحد أو كل إشعارات المستخدم كمقروءة
    if (method === "PATCH") {
      const body = await parseJsonBody(req);
      const requestedUser = normalizeHandle(body.user || body.recipient_username || req.query?.user || "");
      const id = body.id ? String(body.id).trim() : "";
      const markAll = Boolean(body.mark_all || body.mark_all_read);

      if (caller.username && requestedUser && caller.username !== requestedUser) {
        return res.status(403).json({
          success: false,
          error: "لا يمكنك تعديل إشعارات مستخدم آخر."
        });
      }
      const user = caller.username || requestedUser;

      if (!user && !id) {
        return res.status(400).json({
          success: false,
          error: "يجب تحديد user أو id لتحديث حالة القراءة."
        });
      }
      if (user && !isValidHandle(user)) {
        return res.status(400).json({
          success: false,
          error: "اسم المستخدم غير صالح."
        });
      }

      let endpoint = `${url}/rest/v1/notifications?`;
      if (id) {
        endpoint += `id=eq.${encodeURIComponent(id)}`;
        if (user) {
          endpoint += `&recipient_username=ilike.${ilikeValue(user)}`;
        }
      } else if (markAll && user) {
        endpoint += `recipient_username=ilike.${ilikeValue(user)}&is_read=eq.false`;
      } else {
        return res.status(400).json({
          success: false,
          error: "حدد id لإشعار واحد أو mark_all: true لتعليم الكل كمقروء."
        });
      }

      const sbRes = await fetch(endpoint, {
        method: "PATCH",
        headers: supabaseHeaders(key),
        body: JSON.stringify({ is_read: true })
      });

      const updated = await sbRes.json().catch(() => []);
      if (!sbRes.ok) {
        return res.status(sbRes.status || 500).json({
          success: false,
          error: updated?.message || "تعذر تحديث حالة الإشعار."
        });
      }

      return res.status(200).json({
        success: true,
        updated_count: Array.isArray(updated) ? updated.length : 0,
        notifications: Array.isArray(updated) ? updated : []
      });
    }

    return res.status(405).json({
      success: false,
      error: "الطريقة غير مدعومة."
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      error: err?.message || "خطأ داخلي في خادم الإشعارات."
    });
  }
}
