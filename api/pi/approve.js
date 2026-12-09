// Vercel Serverless Function — Pi Mainnet
// Route: POST /api/pi/approve
// Env: PI_SECRET_KEY (or PI_MAINNET_API_KEY) + SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY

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

    if (!paymentId) {
      return res.status(400).json({ error: 'Missing paymentId' });
    }

    const rawSecret = process.env.PI_SECRET_KEY || process.env.PI_MAINNET_API_KEY || '';
    const PI_SECRET_KEY = String(rawSecret).replace(/[^\x20-\x7E]/g, '').trim();

    if (!PI_SECRET_KEY) {
      return res.status(500).json({
        error: 'PI_SECRET_KEY is not configured for Pi Mainnet on Vercel'
      });
    }

    const piHeaders = {
      Authorization: `Key ${PI_SECRET_KEY}`,
      'Content-Type': 'application/json',
    };

    // 1. جلب تفاصيل الدفعة من منصة Pi للتحقق من حالتها قبل الاعتماد
    const lookupRes = await fetch(`https://api.minepi.com/v2/payments/${encodeURIComponent(paymentId)}`, {
      method: 'GET',
      headers: piHeaders,
    });

    if (!lookupRes.ok) {
      const lookupErr = await lookupRes.json().catch(() => ({ message: 'Failed to inspect Pi payment' }));
      return res.status(lookupRes.status).json({
        error: lookupErr?.message || lookupErr?.error || 'Failed to inspect Pi payment on Mainnet'
      });
    }

    const paymentData = await lookupRes.json();

    // إذا كانت الدفعة معتمدة مسبقاً في Pi، نعيد نجاحاً آمناً لتجنب تعطل التدفق
    if (paymentData?.status?.developer_approved) {
      return res.status(200).json({
        approved: true,
        alreadyApproved: true,
        paymentId,
        amount: paymentData?.amount ?? null,
      });
    }

    // 2. اعتماد الدفعة لدى منصة Pi
    const approveRes = await fetch(
      `https://api.minepi.com/v2/payments/${encodeURIComponent(paymentId)}/approve`,
      {
        method: 'POST',
        headers: piHeaders,
      }
    );

    if (!approveRes.ok) {
      const approveErr = await approveRes.json().catch(() => ({ message: 'Pi approve error' }));
      return res.status(approveRes.status).json({
        error: approveErr?.message || approveErr?.error || 'Failed to approve payment on Pi Mainnet'
      });
    }

    const approvedPayment = await approveRes.json().catch(() => paymentData);

    // 3. تسجيل أو تحديث مرجع الدفعة في Supabase (اختياري وآمن إذا كانت متغيرات Supabase متوفرة)
    const supabaseUrl = String(process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
    const supabaseServiceKey = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();

    if (supabaseUrl && supabaseServiceKey) {
      try {
        const sbHeaders = {
          apikey: supabaseServiceKey,
          Authorization: `Bearer ${supabaseServiceKey}`,
          'Content-Type': 'application/json',
          Prefer: 'return=representation',
        };

        const meta = approvedPayment?.metadata || paymentData?.metadata || {};
        const amount = Number(approvedPayment?.amount ?? paymentData?.amount ?? 0);
        const buyerUsername = String(approvedPayment?.user_uid || paymentData?.user_uid || 'pi_user');

        const existingRes = await fetch(
          `${supabaseUrl}/rest/v1/escrow_orders?pi_payment_id=eq.${encodeURIComponent(paymentId)}&limit=1`,
          { method: 'GET', headers: sbHeaders }
        );
        const existingRows = existingRes.ok ? await existingRes.json().catch(() => []) : [];

        if (Array.isArray(existingRows) && existingRows.length > 0) {
          await fetch(
            `${supabaseUrl}/rest/v1/escrow_orders?id=eq.${encodeURIComponent(existingRows[0].id)}`,
            {
              method: 'PATCH',
              headers: sbHeaders,
              body: JSON.stringify({
                status: 'approved_pending_completion',
                gross_amount: amount || existingRows[0].gross_amount || 0,
              }),
            }
          );
        } else {
          await fetch(`${supabaseUrl}/rest/v1/escrow_orders`, {
            method: 'POST',
            headers: sbHeaders,
            body: JSON.stringify({
              pi_payment_id: paymentId,
              item_title: meta.itemTitle || meta.memo || `Nabta Mainnet Order (${paymentId})`,
              buyer_username: buyerUsername,
              seller_username: meta.sellerUsername || 'aamergamil',
              gross_amount: amount,
              status: 'approved_pending_completion',
              dispute_status: 'none',
            }),
          });
        }
      } catch (dbErr) {
        console.warn('Supabase sync warning in /api/pi/approve:', dbErr?.message || dbErr);
      }
    }

    return res.status(200).json({
      approved: true,
      paymentId,
      amount: approvedPayment?.amount ?? paymentData?.amount ?? null,
    });
  } catch (err) {
    return res.status(500).json({
      error: err?.message || 'Unexpected error in /api/pi/approve'
    });
  }
}
