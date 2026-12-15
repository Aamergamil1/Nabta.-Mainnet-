async function renderRealEscrowQr(containerEl, orderLookupId) {
  if (!containerEl) return;
  containerEl.innerHTML = `<div style="padding:12px;text-align:center;color:#666;">جاري تجهيز كود التسليم...</div>`;

  try {
    const res = await fetch("/api/escrow/qr", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: orderLookupId, order_code: orderLookupId })
    });
    const data = await res.json();

    if (!res.ok || !data.success) {
      containerEl.innerHTML = `<div style="padding:12px;text-align:center;color:#c0392b;">${data.error || "تعذر تحميل كود QR"}</div>`;
      return;
    }

    containerEl.innerHTML = `
      <div style="display:flex;flex-direction:column;align-items:center;gap:8px;padding:12px;">
        <canvas id="escrow-qr-canvas"></canvas>
        <div style="font-weight:700;font-size:14px;">${data.order_code}</div>
        <div style="font-size:11px;color:#666;word-break:break-all;text-align:center;">${data.qr_token}</div>
      </div>
    `;

    const canvas = containerEl.querySelector("#escrow-qr-canvas");
    if (window.QRCode && canvas) {
      await window.QRCode.toCanvas(canvas, data.qr_payload, {
        width: 210,
        margin: 2,
        color: { dark: "#1b4332", light: "#ffffff" }
      });
    }
  } catch (err) {
    containerEl.innerHTML = `<div style="padding:12px;text-align:center;color:#c0392b;">حدث خطأ أثناء توليد QR</div>`;
  }
}
