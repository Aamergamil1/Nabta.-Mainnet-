async function confirmDeliveryAndReleaseEscrow(rawQrTextOrCode, manualToken = "") {
  let orderCode = String(rawQrTextOrCode || "").trim();
  let qrToken = String(manualToken || "").trim();

  // إذا كان النص المقروء من كاميرا الـ QR بصيغة JSON
  try {
    const parsed = JSON.parse(orderCode);
    if (parsed && typeof parsed === "object") {
      orderCode = String(parsed.order_code || orderCode).trim();
      qrToken = String(parsed.qr_token || qrToken).trim();
    }
  } catch (_) {}

  const res = await fetch("/api/escrow/release", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ order_code: orderCode, qr_token: qrToken })
  });

  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.error || "فشل تأكيد الاستلام وتحرير الأموال");
  }
  return data;
}
