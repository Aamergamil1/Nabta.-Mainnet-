export default async function handler(req, res) {
  if (req.method === "OPTIONS") {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, x-admin-username");
    return res.status(200).end();
  }

  if (req.method !== "POST") {
    return res.status(405).json({ success: false, error: "Method not allowed" });
  }

  try {
    const supabaseUrl = String(process.env.SUPABASE_URL || "")
      .trim()
      .replace(/\/+$/, "");
    const supabaseServiceKey = String(process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();

    if (!supabaseUrl || !supabaseServiceKey) {
      return res.status(500).json({
        success: false,
        error: "Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY on Vercel"
      });
    }

    const body = req.body && typeof req.body === "object" ? req.body : {};
    const rawAdmin =
      req.headers["x-admin-username"] ||
      body.admin_username ||
      body.admin ||
      "";
    const adminUsername = String(rawAdmin)
      .trim()
      .replace(/^@+/, "")
      .toLowerCase();

    if (!adminUsername) {
      return res.status(401).json({
        success: false,
        error: "Admin username is required"
      });
    }

    const headers = {
      apikey: supabaseServiceKey,
      Authorization: `Bearer ${supabaseServiceKey}`,
      "Content-Type": "application/json",
      Prefer: "return=representation"
    };

    // 1. التحقق من صلاحية المدير في جدول admin_users على Mainnet
    const adminRes = await fetch(
      `${supabaseUrl}/rest/v1/admin_users?username=ilike.${encodeURIComponent(adminUsername)}&limit=1`,
      { headers }
    );
    if (!adminRes.ok) {
      const errText = await adminRes.text();
      return res.status(500).json({
        success: false,
        error: `Failed to verify admin user: ${errText}`
      });
    }

    const admins = await adminRes.json();
    const adminRecord = Array.isArray(admins) ? admins[0] : null;
    if (!adminRecord || adminRecord.is_active === false) {
      return res.status(403).json({
        success: false,
        error: "Unauthorized admin account on Mainnet"
      });
    }

    const action = String(body.action || "").trim();
    const targetId = String(body.target_id || "").trim();
    const reason = String(body.reason || "").trim();

    if (!action || !targetId) {
      return res.status(400).json({
        success: false,
        error: "Missing action or target_id"
      });
    }

    let detailsMessage = "";

    // 2. تنفيذ الإجراء المطلوب على جداول Mainnet
    if (action === "toggle_merchant_active") {
      const nextActive = typeof body.is_active === "boolean" ? body.is_active : true;
      const patchRes = await fetch(
        `${supabaseUrl}/rest/v1/merchants?id=eq.${encodeURIComponent(targetId)}`,
        {
          method: "PATCH",
          headers,
          body: JSON.stringify({ is_active: nextActive })
        }
      );
      if (!patchRes.ok) {
        const errText = await patchRes.text();
        return res.status(500).json({ success: false, error: `Merchant update failed: ${errText}` });
      }
      const updated = await patchRes.json();
      const merchantUser = Array.isArray(updated) && updated[0]?.pi_username ? `@${updated[0].pi_username}` : targetId;
      detailsMessage = nextActive
        ? `تم تفعيل التاجر ${merchantUser} على Mainnet`
        : `تم إيقاف التاجر ${merchantUser} على Mainnet`;
    } else if (action === "approve_withdrawal") {
      const patchRes = await fetch(
        `${supabaseUrl}/rest/v1/withdrawals?id=eq.${encodeURIComponent(targetId)}`,
        {
          method: "PATCH",
          headers,
          body: JSON.stringify({
            status: "approved",
            reviewed_by: adminUsername,
            reviewed_at: new Date().toISOString()
          })
        }
      );
      if (!patchRes.ok) {
        const errText = await patchRes.text();
        return res.status(500).json({ success: false, error: `Withdrawal approval failed: ${errText}` });
      }
      detailsMessage = `تمت الموافقة على طلب السحب (${targetId})`;
    } else if (action === "reject_withdrawal") {
      if (!reason) {
        return res.status(400).json({ success: false, error: "Rejection reason is required" });
      }
      const patchRes = await fetch(
        `${supabaseUrl}/rest/v1/withdrawals?id=eq.${encodeURIComponent(targetId)}`,
        {
          method: "PATCH",
          headers,
          body: JSON.stringify({
            status: "rejected",
            rejection_reason: reason,
            reviewed_by: adminUsername,
            reviewed_at: new Date().toISOString()
          })
        }
      );
      if (!patchRes.ok) {
        const errText = await patchRes.text();
        return res.status(500).json({ success: false, error: `Withdrawal rejection failed: ${errText}` });
      }
      detailsMessage = `تم رفض طلب السحب (${targetId}) — السبب: ${reason}`;
    } else if (action === "resolve_dispute_seller" || action === "resolve_dispute_buyer") {
      const toSeller = action === "resolve_dispute_seller";
      const patchRes = await fetch(
        `${supabaseUrl}/rest/v1/escrow_orders?id=eq.${encodeURIComponent(targetId)}`,
        {
          method: "PATCH",
          headers,
          body: JSON.stringify({
            status: toSeller ? "released_to_seller" : "refunded_to_buyer",
            dispute_status: "resolved",
            resolution_note: reason || (toSeller ? "Resolved in favor of seller" : "Refunded to buyer"),
            resolved_by: adminUsername,
            resolved_at: new Date().toISOString()
          })
        }
      );
      if (!patchRes.ok) {
        const errText = await patchRes.text();
        return res.status(500).json({ success: false, error: `Dispute resolution failed: ${errText}` });
      }
      detailsMessage = toSeller
        ? `تم حسم النزاع (${targetId}) لصالح التاجر`
        : `تم حسم النزاع (${targetId}) لصالح المشتري`;
    } else {
      return res.status(400).json({
        success: false,
        error: `Unsupported action: ${action}`
      });
    }

    // 3. تسجيل الإجراء في سجل التدقيق admin_audit_logs
    await fetch(`${supabaseUrl}/rest/v1/admin_audit_logs`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        admin_username: adminUsername,
        action,
        target_id: targetId,
        details: { message: detailsMessage, reason: reason || null }
      })
    }).catch(() => {});

    return res.status(200).json({
      success: true,
      action,
      target_id: targetId,
      message: "Action executed successfully",
      details: detailsMessage
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      error: err?.message || "Unexpected server error in admin action"
    });
  }
}
