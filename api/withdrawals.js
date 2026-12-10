export default async function handler(req, res) {
  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY;

  if (!supabaseUrl || !supabaseKey) {
    return res.status(500).json({
      ok: false,
      error: "Supabase environment variables are missing."
    });
  }

  const headers = {
    "Content-Type": "application/json",
    apikey: supabaseKey,
    Authorization: `Bearer ${supabaseKey}`
  };

  if (req.method === "GET") {
    try {
      const merchant = (req.query?.merchant || "").trim();
      const query = merchant
        ? `merchant_username=eq.${encodeURIComponent(merchant)}&order=created_at.desc`
        : "order=created_at.desc";

      const response = await fetch(
        `${supabaseUrl}/rest/v1/withdrawals?${query}`,
        { headers }
      );
      const data = await response.json().catch(() => []);

      if (!response.ok) {
        return res.status(200).json({ ok: true, withdrawals: [], warning: data });
      }

      return res.status(200).json({ ok: true, withdrawals: data });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err.message });
    }
  }

  if (req.method === "POST") {
    try {
      const body =
        typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};

      const merchantUsername = String(body.merchant_username || "").trim();
      const amountPi = Number(body.amount_pi || 0);
      const network = String(body.network || "mainnet").trim();
      const status = String(body.status || "pending").trim();
      const notes = body.notes ? String(body.notes).trim() : null;

      if (!merchantUsername || !Number.isFinite(amountPi) || amountPi <= 0) {
        return res.status(400).json({
          ok: false,
          error: "Invalid merchant_username or amount_pi."
        });
      }

      const payload = {
        merchant_username: merchantUsername,
        amount_pi: amountPi,
        network,
        status,
        notes
      };

      const response = await fetch(`${supabaseUrl}/rest/v1/withdrawals`, {
        method: "POST",
        headers: {
          ...headers,
          Prefer: "return=representation"
        },
        body: JSON.stringify(payload)
      });

      const created = await response.json().catch(() => null);

      if (!response.ok) {
        return res.status(response.status).json({
          ok: false,
          error: created?.message || "Failed to insert withdrawal request.",
          details: created
        });
      }

      return res.status(201).json({
        ok: true,
        withdrawal: Array.isArray(created) ? created[0] : created
      });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err.message });
    }
  }

  return res.status(405).json({ ok: false, error: "Method not allowed." });
}
