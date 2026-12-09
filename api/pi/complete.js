// Vercel Serverless Function — Pi Mainnet
// Route: POST /api/pi/complete
// Env:
//   PI_SECRET_KEY (or PI_MAINNET_API_KEY)
//   SUPABASE_URL
//   SUPABASE_SERVICE_ROLE_KEY

const PI_API_BASE = 'https://api.minepi.com/v2';

async function recordMainnetCompletion({ username, amount, plan, paymentId, txid, metadata }) {
  const url = String(process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const key = String(process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY || '').trim();
  if (!url || !key) {
    return { skipped: true, reason: 'Supabase env vars not configured' };
  }

  const headers = {
    apikey: key,
    Authorization: `Bearer ${key}`,
    'Content-Type': 'application/json',
    Prefer: 'return=representation',
  };

  const results = {
    escrow_orders: { skipped: true },
    payments: { skipped: true },
    user_profiles: { skipped: true },
  };

  const numericAmount = Number(amount);
  const safeAmount = Number.isFinite(numericAmount) ? numericAmount : 0;
  const buyerUser = String(username || 'pi_user').trim();
  const sellerUser = String(metadata?.sellerUsername || 'aamergamil').trim();
  const itemTitle = String(metadata?.itemTitle || metadata?.memo || `Nabta Mainnet Order (${paymentId})`).trim();

  // 1) تحديث أو إنشاء سجل الطلب في جدول escrow_orders الخاص بـ Mainnet
  try {
    const existingRes = await fetch(
      `${url}/rest/v1/escrow_orders?pi_payment_id=eq.${encodeURIComponent(paymentId)}&limit=1`,
      { method: 'GET', headers }
    );
    const existingRows = existingRes.ok ? await existingRes.json().catch(() => []) : [];

    if (Array.isArray(existingRows) && existingRows.length > 0) {
      const patchRes = await fetch(
        `${url}/rest/v1/escrow_orders?id=eq.${encodeURIComponent(existingRows[0].id)}`,
        {
          method: 'PATCH',
          headers,
          body: JSON.stringify({
            txid,
            buyer_username: buyerUser || existingRows[0].buyer_username,
            gross_amount: safeAmount || existingRows[0].gross_amount || 0,
            status: 'held_in_escrow',
          }),
        }
      );
      results.escrow_orders = patchRes.ok
        ? { ok: true, mode: 'updated' }
        : { ok: false, status: patchRes.status, detail: (await patchRes.text().catch(() => '')).slice(0, 250) };
    } else {
      const insertRes = await fetch(`${url}/rest/v1/escrow_orders`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          pi_payment_id: paymentId,
          txid,
          item_title: itemTitle,
          buyer_username: buyerUser,
          seller_username: sellerUser,
          gross_amount: safeAmount,
          status: 'held_in_escrow',
          dispute_status: 'none',
        }),
      });
      results.escrow_orders = insertRes.ok
        ? { ok: true, mode: 'inserted' }
        : { ok: false, status: insertRes.status, detail: (await insertRes.text().catch(() => '')).slice(0, 250) };
    }
  } catch (e) {
    results.escrow_orders = { ok: false, detail: e?.message || 'escrow_orders error' };
  }

  // 2) محاولة تسجيل مرجعية في جدول payments إذا كان موجوداً في قاعدة البيانات
  try {
    const paymentRow = {
      username: buyerUser,
      amount: safeAmount,
      payment_id: paymentId,
      status: 'completed_mainnet',
      txid,
    };
    let r = await fetch(`${url}/rest/v1/payments`, {
      method: 'POST',
      headers,
      body: JSON.stringify(paymentRow),
    });
    if (!r.ok) {
      const errText = await r.text().catch(() => '');
      if (errText.includes('txid')) {
        delete paymentRow.txid;
        r = await fetch(`${url}/rest/v1/payments`, {
          method: 'POST',
          headers,
          body: JSON.stringify(paymentRow),
        });
      }
      results.payments = r.ok
        ? { ok: true }
        : { ok: false, status: r.status, detail: errText.slice(0, 200) };
    } else {
      results.payments = { ok: true };
    }
  } catch (e) {
    results.payments = { ok: false, detail: e?.message || 'payments error' };
  }

  // 3) تحديث ملف المستخدم إذا كان جدول user_profiles موجوداً
  if (username && plan) {
    try {
      const expiry = new Date();
      expiry.setDate(expiry.getDate() + 30);
      const p = await fetch(`${url}/rest/v1/user_profiles?on_conflict=username`, {
        method: 'POST',
        headers: {
          ...headers,
          Prefer: 'resolution=merge-duplicates,return=minimal',
        },
        body: JSON.stringify({
          username: buyerUser,
          plan_type: plan || 'standard',
          subscription_expiry: expiry.toISOString(),
        }),
      });
      results.user_profiles = p.ok
        ? { ok: true }
        : { ok: false, status: p.status, detail: (await p.text().catch(() => '')).slice(0, 200) };
    } catch (e) {
      results.user_profiles = { ok: false, detail: e?.message || 'user_profiles error' };
    }
  }

  return results;
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const paymentId = String(body.paymentId || '').trim();
    const txid = String(body.txid || '').trim();

    if (!paymentId || !txid) {
      return res.status(400).json({ error: 'Missing paymentId or txid' });
    }

    const rawSecret = process.env.PI_SECRET_KEY || process.env.PI_MAINNET_API_KEY || '';
    const PI_SECRET_KEY = String(rawSecret).replace(/[^\x20-\x7E]/g, '').trim();

    if (!PI_SECRET_KEY) {
      return res.status(500).json({
        error: 'PI_SECRET_KEY is not configured for Pi Mainnet on Vercel'
      });
    }

    const response = await fetch(`${PI_API_BASE}/payments/${encodeURIComponent(paymentId)}/complete`, {
      method: 'POST',
      headers: {
        Authorization: `Key ${PI_SECRET_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ txid }),
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({ message: 'Pi API completion error' }));
      return res.status(response.status).json({ error });
    }

    const data = await response.json().catch(() => ({}));
    const payment = data && data.amount !== undefined ? data : (data.payment || data);
    const metadata = payment?.metadata || body.metadata || {};
    const amount = payment?.amount ?? body.amount ?? null;
    const plan = metadata?.plan || body.plan || body.plan_type || 'standard';
    const username = body.username || metadata?.username || payment?.user_uid || null;

    let recording = { skipped: true, reason: 'No payment details to record' };
    if (paymentId || username || amount !== null) {
      recording = await recordMainnetCompletion({
        username,
        amount,
        plan,
        paymentId,
        txid,
        metadata,
      }).catch((e) => ({ ok: false, detail: e?.message || 'Recording error' }));
    }

    return res.status(200).json({
      completed: true,
      paymentId,
      txid,
      data,
      recording,
    });
  } catch (err) {
    return res.status(500).json({ error: err?.message || 'Unexpected error in /api/pi/complete' });
  }
}
