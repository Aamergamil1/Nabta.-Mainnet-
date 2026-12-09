export default async function handler(req, res) {
  if (req.method !== "GET") {
    return res.status(405).json({
      success: false,
      error: "Method not allowed. Use GET."
    });
  }

  try {
    const supabaseUrl = String(process.env.SUPABASE_URL || "")
      .trim()
      .replace(/\/+$/, "");
    const serviceRoleKey = String(process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();

    if (!supabaseUrl || !serviceRoleKey) {
      return res.status(500).json({
        success: false,
        error: "Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in Vercel environment variables."
      });
    }

    const rawAdmin =
      req.headers?.["x-admin-username"] ||
      req.query?.admin ||
      req.query?.admin_user ||
      "aamergamil";

    const adminUsername = String(rawAdmin)
      .trim()
      .replace(/^@+/, "")
      .toLowerCase();

    if (!adminUsername) {
      return res.status(400).json({
        success: false,
        error: "Admin username is required."
      });
    }

    const headers = {
      apikey: serviceRoleKey,
      Authorization: `Bearer ${serviceRoleKey}`,
      "Content-Type": "application/json"
    };

    const adminCheckRes = await fetch(
      `${supabaseUrl}/rest/v1/admin_users?select=*`,
      { method: "GET", headers }
    );

    const adminText = await adminCheckRes.text();
    let adminRows = null;
    try {
      adminRows = JSON.parse(adminText);
    } catch (_) {
      adminRows = adminText;
    }

    if (!adminCheckRes.ok) {
      return res.status(403).json({
        success: false,
        error: `DB Query Error (${adminCheckRes.status}): ${
          typeof adminRows === "string" ? adminRows : JSON.stringify(adminRows)
        }`,
        checked_username: adminUsername
      });
    }

    const matchedAdmin = Array.isArray(adminRows)
      ? adminRows.find((r) => {
          const uname = String(r?.pi_username || r?.username || "")
            .trim()
            .replace(/^@+/, "")
            .toLowerCase();
          return uname === adminUsername && r?.is_active !== false;
        })
      : null;

    if (!matchedAdmin) {
      const foundList = Array.isArray(adminRows)
        ? adminRows.map((r) => `${r?.pi_username || r?.username || "?"}(active=${r?.is_active})`)
        : [];
      return res.status(403).json({
        success: false,
        error: `Not authorized for @${adminUsername}. Rows=${Array.isArray(adminRows) ? adminRows.length : 0} | Found=[${foundList.join(", ")}]`,
        checked_username: adminUsername
      });
    }

    // جلب بيانات اللوحة عند التحقق بنجاح
    const [ordersRes, merchantsRes, productsRes, withdrawalsRes, logsRes] = await Promise.all([
      fetch(`${supabaseUrl}/rest/v1/escrow_orders?select=*&order=created_at.desc`, { headers }),
      fetch(`${supabaseUrl}/rest/v1/merchants?select=*`, { headers }),
      fetch(`${supabaseUrl}/rest/v1/products?select=*`, { headers }).catch(() => null),
      fetch(`${supabaseUrl}/rest/v1/withdrawals?select=*&order=created_at.desc`, { headers }),
      fetch(`${supabaseUrl}/rest/v1/admin_audit_logs?select=*&order=created_at.desc&limit=25`, { headers })
    ]);

    const safeJson = async (r) => {
      try {
        if (!r || !r.ok) return [];
        const d = await r.json();
        return Array.isArray(d) ? d : [];
      } catch (_) {
        return [];
      }
    };

    const [orders, merchants, products, withdrawals, auditLogs] = await Promise.all([
      safeJson(ordersRes),
      safeJson(merchantsRes),
      safeJson(productsRes),
      safeJson(withdrawalsRes),
      safeJson(logsRes)
    ]);

    let grossTotal = 0;
    let heldTotal = 0;
    let releasedTotal = 0;
    let feesTotal = 0;
    let activeOrdersCount = 0;
    let openDisputesCount = 0;

    for (const o of orders) {
      const status = String(o?.status || "").toLowerCase();
      const gross = Number(o?.gross_amount || 0);
      const fee = Number(o?.platform_fee ?? gross * Number(o?.fee_rate ?? 0.05));

      if (status !== "cancelled" && status !== "refunded") {
        grossTotal += gross;
        feesTotal += fee;
      }

      if (status === "released" || status === "completed") {
        releasedTotal += gross;
      } else if (status === "held_in_escrow" || status === "pending" || status === "in_escrow" || status === "disputed") {
        heldTotal += gross;
        activeOrdersCount += 1;
      }

      if (o?.dispute_status === "open" || status === "disputed") {
        openDisputesCount += 1;
      }
    }

    const activeMerchantsCount = merchants.filter((m) => m?.is_active !== false).length;
    const pendingWithdrawalsCount = withdrawals.filter((w) => w?.status === "pending").length;
    const pendingProductsCount = products.filter((p) => p?.active === false).length;

    return res.status(200).json({
      success: true,
      environment: "mainnet",
      admin: {
        username: matchedAdmin.pi_username || matchedAdmin.username || adminUsername,
        role: matchedAdmin.role || "super_admin"
      },
      kpis: {
        gross_total_pi: Number(grossTotal.toFixed(4)),
        held_pi: Number(heldTotal.toFixed(4)),
        released_pi: Number(releasedTotal.toFixed(4)),
        platform_fees_pi: Number(feesTotal.toFixed(4)),
        merchants_count: merchants.length,
        active_merchants_count: activeMerchantsCount,
        active_orders_count: activeOrdersCount,
        pending_withdrawals_count: pendingWithdrawalsCount,
        open_disputes_count: openDisputesCount,
        pending_products_count: pendingProductsCount
      },
      merchants,
      orders,
      withdrawals,
      audit_logs: auditLogs
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      error: `Overview handler crash: ${err?.message || String(err)}`
    });
  }
}
