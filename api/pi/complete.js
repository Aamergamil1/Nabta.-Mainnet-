import crypto from "node:crypto";

// Vercel Serverless Function — Pi Mainnet
// Route: POST /api/pi/complete
// Env:
//   PI_SECRET_KEY (or PI_MAINNET_API_KEY)
//   SUPABASE_URL
//   SUPABASE_SERVICE_ROLE_KEY

const PI_API_BASE = 'https://api.minepi.com/v2';

async function sendWithColumnFallback(url, method, headers, initialPayload) {
  let payload = { ...initialPayload };
  for (let i = 0; i < 12; i++) {
    const res = await fetch(url, {
      method,
      headers,
      body: JSON.stringify(payload),
    });

    if (res.ok) {
      const data = await res.json().catch(() => ({}));
      return { ok: true, status: res.status, data };
    }

    const rawText = await res.text().catch(() => '');
    let parsedErr = null;
    try {
      parsedErr = JSON.parse(rawText);
    } catch {
      parsedErr = null;
    }

    const errMsg = String(parsedErr?.message || parsedErr?.details || rawText || '');
    const match = errMsg.match(/Could not find the '([^']+)' column/i);
    if (match && match[1] && Object.prototype.hasOwnProperty.call(payload, match[1])) {
      delete payload[match[1]];
      continue;
    }

    return { ok: false, status: res.status, detail: errMsg.slice(0, 250) };
  }

  return { ok: false, status: 400, detail: 'Column fallback limit reached' };
}

async function recordMainnetCompletion({ username, amount, plan, paymentId, txid, metadata }) {
  const url = String(process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const key = String(process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY || '').trim();
  if (!url || !key) {
    return { skipped: true, reason: 'Supabase env vars not configured', order: null };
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
    order: null,
    escrow_code: null,
    order_code: null,
    qr_token: null,
    qr_payload: null,
  };

  const numericAmount = Number(amount);
  const safeAmount = Number.isFinite(numericAmount) ? numericAmount : 0;
  const buyerUser = String(username || metadata?.buyerUsername || 'pi_user').trim();
  const sellerUser = String(metadata?.sellerUsername || 'aamergamil').trim();
  const itemTitle = String(metadata?.itemTitle || metadata?.memo || `Nabta Mainnet Order (${paymentId})`).trim();
  const suffix = crypto.randomBytes(2).toString('hex').toUpperCase();
  const timePart = Date.now().toString(36).toUpperCase();

  // 1) تحديث أو إنشاء سجل الطلب في جدول escrow_orders الخاص بـ Mainnet
  try {
    let existingRows = [];
    const byPiIdRes = await fetch(
      `${url}/rest/v1/escrow_orders?pi_payment_id=eq.${encodeURIComponent(paymentId)}&limit=1`,
      { method: 'GET', headers }
    );
    if (byPiIdRes.ok) {
      existingRows = await byPiIdRes.json().catch(() => []);
    } else {
      const byPaymentIdRes = await fetch(
        `${url}/rest/v1/escrow_orders?payment_id=eq.${encodeURIComponent(paymentId)}&limit=1`,
        { method: 'GET', headers }
      );
      existingRows = byPaymentIdRes.ok ? await byPaymentIdRes.json().catch(() => []) : [];
    }

    if (Array.isArray(existingRows) && existingRows.length > 0) {
      const currentRow = existingRows[0];
      const resolvedEscrowCode =
        currentRow.escrow_code || metadata?.escrow_code || `ESC-${timePart}-${suffix}`;
      const resolvedOrderCode =
        currentRow.order_code || metadata?.order_code || `ORD-${timePart}-${suffix}`;
      const resolvedQrToken =
        currentRow.qr_token || currentRow.metadata?.qr_token || crypto.randomUUID();

      const patchRes = await sendWithColumnFallback(
        `${url}/rest/v1/escrow_orders?id=eq.${encodeURIComponent(currentRow.id)}`,
        'PATCH',
        headers,
        {
          txid,
          buyer_username: buyerUser || currentRow.buyer_username,
          gross_amount: safeAmount || currentRow.gross_amount || 0,
          amount_pi: safeAmount || currentRow.amount_pi || 0,
          escrow_code: resolvedEscrowCode,
          order_code: resolvedOrderCode,
          qr_token: resolvedQrToken,
          qr_used: currentRow.qr_used ?? false,
          status: 'held_in_escrow',
          metadata: {
            ...(currentRow.metadata && typeof currentRow.metadata === 'object' ? currentRow.metadata : {}),
            ...(metadata && typeof metadata === 'object' ? metadata : {}),
            escrow_code: resolvedEscrowCode,
            order_code: resolvedOrderCode,
            qr_token: resolvedQrToken,
            qr_used: currentRow.qr_used ?? false,
          },
        }
      );

      const updatedRow = Array.isArray(patchRes.data) ? patchRes.data[0] : (patchRes.data || currentRow);
      results.order = updatedRow;
      results.escrow_code = updatedRow?.escrow_code || resolvedEscrowCode;
      results.order_code = updatedRow?.order_code || resolvedOrderCode;
      results.qr_token = updatedRow?.qr_token || resolvedQrToken;
      results.qr_payload = JSON.stringify({
        escrow_code: results.escrow_code,
        order_code: results.order_code,
        qr_token: results.qr_token,
        paymentId,
        txid,
      });

      results.escrow_orders = patchRes.ok
        ? { ok: true, mode: 'updated' }
        : { ok: false, status: patchRes.status, detail: patchRes.detail };
    } else {
      const feeRate = 0.05;
      const platformFee = Number((safeAmount * feeRate).toFixed(8));
      const sellerPayout = Number((safeAmount - platformFee).toFixed(8));
      const autoEscrowCode =
        metadata?.escrow_code && String(metadata.escrow_code).trim()
          ? String(metadata.escrow_code).trim()
          : `ESC-${timePart}-${suffix}`;
      const autoOrderCode =
        metadata?.order_code && String(metadata.order_code).trim()
          ? String(metadata.order_code).trim()
          : `ORD-${timePart}-${suffix}`;
      const qrToken = crypto.randomUUID();

      const insertRes = await sendWithColumnFallback(
        `${url}/rest/v1/escrow_orders`,
        'POST',
        headers,
        {
          pi_payment_id: paymentId,
          payment_id: paymentId,
          txid,
          item_title: itemTitle,
          product_name: itemTitle,
          buyer_username: buyerUser,
          seller_username: sellerUser,
          gross_amount: safeAmount,
          amount_pi: safeAmount,
          fee_rate: feeRate,
          platform_fee: platformFee,
          seller_payout: sellerPayout,
          escrow_code: autoEscrowCode,
          order_code: autoOrderCode,
          qr_token: qrToken,
          qr_used: false,
          status: 'held_in_escrow',
          dispute_status: 'none',
          metadata: {
            ...(metadata && typeof metadata === 'object' ? metadata : {}),
            escrow_code: autoEscrowCode,
            order_code: autoOrderCode,
            qr_token: qrToken,
            qr_used: false,
          },
        }
      );

      const createdRow = Array.isArray(insertRes.data) ? insertRes.data[0] : (insertRes.data || null);
      results.order = createdRow;
      results.escrow_code = createdRow?.escrow_code || autoEscrowCode;
      results.order_code = createdRow?.order_code || autoOrderCode;
      results.qr_token = createdRow?.qr_token || qrToken;
      results.qr_payload = JSON.stringify({
        escrow_code: results.escrow_code,
        order_code: results.order_code,
        qr_token: results.qr_token,
        paymentId,
        txid,
      });

      results.escrow_orders = insertRes.ok
        ? { ok: true, mode: 'inserted' }
        : { ok: false, status: insertRes.status, detail: insertRes.detail };
    }
  } catch (e) {
    results.escrow_orders = { ok: false, detail: e?.message || 'escrow_orders error' };
  }

  // 2) محاولة تسجيل مرجع في جدول payments إذا كان موجوداً في قاعدة البيانات
  try {
    const paymentRes = await sendWithColumnFallback(
      `${url}/rest/v1/payments`,
      'POST',
      headers,
      {
        username: buyerUser,
        amount: safeAmount,
        payment_id: paymentId,
        pi_payment_id: paymentId,
        status: 'completed_mainnet',
        txid,
      }
    );
    results.payments = paymentRes.ok
      ? { ok: true }
      : { ok: false, status: paymentRes.status, detail: paymentRes.detail };
  } catch (e) {
    results.payments = { ok: false, detail: e?.message || 'payments error' };
  }

  // 3) تحديث ملف المستخدم إذا كان جدول user_profiles موجوداً
  if (username && plan) {
    try {
      const expiry = new Date();
      expiry.setDate(expiry.getDate() + 30);
      const profileRes = await sendWithColumnFallback(
        `${url}/rest/v1/user_profiles?on_conflict=username`,
        'POST',
        {
          ...headers,
          Prefer: 'resolution=merge-duplicates,return=minimal',
        },
        {
          username: buyerUser,
          plan_type: plan || 'standard',
          subscription_expiry: expiry.toISOString(),
        }
      );
      results.user_profiles = profileRes.ok
        ? { ok: true }
        : { ok: false, status: profileRes.status, detail: profileRes.detail };
    } catch (e) {
      results.user_profiles = { ok: false, detail: e?.message || 'user_profiles error' };
    }
  }

  return results;
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const paymentId = String(body.paymentId || body.payment_id || '').trim();
    const txid = String(body.txid || '').trim();

    if (!paymentId || !txid) {
      return res.status(400).json({ ok: false, error: 'Missing paymentId or txid' });
    }

    const rawSecret = process.env.PI_SECRET_KEY || process.env.PI_MAINNET_API_KEY || '';
    const PI_SECRET_KEY = String(rawSecret).replace(/[^\x20-\x7E]/g, '').trim();

    if (!PI_SECRET_KEY) {
      return res.status(500).json({
        ok: false,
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
      return res.status(response.status).json({ ok: false, error });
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
      ok: true,
      completed: true,
      paymentId,
      txid,
      order: recording?.order || null,
      escrow_code: recording?.escrow_code || null,
      order_code: recording?.order_code || null,
      qr_token: recording?.qr_token || null,
      qr_payload: recording?.qr_payload || null,
      data,
      recording,
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err?.message || 'Unexpected error in /api/pi/complete' });
  }
}
