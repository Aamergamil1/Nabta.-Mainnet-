// Vercel Serverless Function — Pi Mainnet
// Route: POST /api/pi/approve
// Env: PI_SECRET_KEY (or PI_MAINNET_API_KEY) + SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY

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

    if (!paymentId) {
      return res.status(400).json({ ok: false, error: 'Missing paymentId' });
    }

    const rawSecret = process.env.PI_SECRET_KEY || process.env.PI_MAINNET_API_KEY || '';
    const PI_SECRET_KEY = String(rawSecret).replace(/[^\x20-\x7E]/g, '').trim();

    if (!PI_SECRET_KEY) {
      return res.status(500).json({
        ok: false,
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
        ok: false,
        error: lookupErr?.message || lookupErr?.error || 'Failed to inspect Pi payment on Mainnet'
      });
    }

    const paymentData = await lookupRes.json();

    // إذا كانت الدفعة معتمدة مسبقاً في Pi، نعيد نجاحاً آمناً لتجنب تعطل التدفق
    if (paymentData?.status?.developer_approved) {
      return res.status(200).json({
        ok: true,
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
        ok: false,
        error: approveErr?.message || approveErr?.error || 'Failed to approve payment on Pi Mainnet'
      });
    }

    const approvedPayment = await approveRes.json().catch(() => paymentData);

    // 3. تسجيل أو تحديث مرجع الدفعة في Supabase بشكل آمن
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
        const buyerUsername = String(
          meta.buyerUsername || approvedPayment?.user_uid || paymentData?.user_uid || 'pi_user'
        );

        let existingRows = [];
        const byPaymentIdRes = await fetch(
          `${supabaseUrl}/rest/v1/escrow_orders?payment_id=eq.${encodeURIComponent(paymentId)}&limit=1`,
          { method: 'GET', headers: sbHeaders }
        );
        if (byPaymentIdRes.ok) {
          existingRows = await byPaymentIdRes.json().catch(() => []);
        } else {
          const byPiPaymentIdRes = await fetch(
            `${supabaseUrl}/rest/v1/escrow_orders?pi_payment_id=eq.${encodeURIComponent(paymentId)}&limit=1`,
            { method: 'GET', headers: sbHeaders }
          );
          existingRows = byPiPaymentIdRes.ok ? await byPiPaymentIdRes.json().catch(() => []) : [];
        }

        const safeSend = async (url, method, initialPayload) => {
          let payload = { ...initialPayload };
          for (let i = 0; i < 10; i++) {
            const r = await fetch(url, {
              method,
              headers: sbHeaders,
              body: JSON.stringify(payload),
            });
            if (r.ok) return true;
            const errJson = await r.json().catch(() => ({}));
            const msg = String(errJson?.message || errJson?.details || '');
            const m = msg.match(/Could not find the '([^']+)' column/i);
            if (m && m[1] && Object.prototype.hasOwnProperty.call(payload, m[1])) {
              delete payload[m[1]];
              continue;
            }
            break;
          }
          return false;
        };

        if (Array.isArray(existingRows) && existingRows.length > 0) {
          await safeSend(
            `${supabaseUrl}/rest/v1/escrow_orders?id=eq.${encodeURIComponent(existingRows[0].id)}`,
            'PATCH',
            {
              status: 'approved_pending_completion',
              amount_pi: amount || existingRows[0].amount_pi || 0,
              gross_amount: amount || existingRows[0].gross_amount || 0,
            }
          );
        } else {
          await safeSend(`${supabaseUrl}/rest/v1/escrow_orders`, 'POST', {
            payment_id: paymentId,
            pi_payment_id: paymentId,
            product_name: meta.itemTitle || meta.memo || `Nabta Mainnet Order (${paymentId})`,
            item_title: meta.itemTitle || meta.memo || `Nabta Mainnet Order (${paymentId})`,
            buyer_username: buyerUsername,
            seller_username: meta.sellerUsername || 'aamergamil',
            amount_pi: amount,
            gross_amount: amount,
            status: 'approved_pending_completion',
            dispute_status: 'none',
          });
        }
      } catch (dbErr) {
        console.warn('Supabase sync warning in /api/pi/approve:', dbErr?.message || dbErr);
      }
    }

    return res.status(200).json({
      ok: true,
      approved: true,
      paymentId,
      amount: approvedPayment?.amount ?? paymentData?.amount ?? null,
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: err?.message || 'Unexpected error in /api/pi/approve'
    });
  }
}
