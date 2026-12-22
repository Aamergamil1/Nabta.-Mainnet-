export const COIXA_BASE = "https://explorer.coixa.xyz";

export function buildCoixaUrl({
  network = "mainnet", // أو "testnet" من إعدادات بيئة التطبيق
  type,
  value,
  compare = [],
}) {
  const net = network === "testnet" ? "testnet" : "mainnet";

  switch (type) {
    case "account":
      return `${COIXA_BASE}/${net}/account/${encodeURIComponent(value)}`;
    case "tx":
      return `${COIXA_BASE}/${net}/tx/${encodeURIComponent(value)}`;
    case "ledger":
      return `${COIXA_BASE}/${net}/ledger/${encodeURIComponent(value)}`;
    case "asset":
      return `${COIXA_BASE}/${net}/asset/${encodeURIComponent(value)}`;
    case "pool":
      return `${COIXA_BASE}/${net}/liquidity-pool/${encodeURIComponent(value)}`;
    case "compare":
      return `${COIXA_BASE}/${net}/compare?t=${encodeURIComponent(
        compare.slice(0, 4).join(",")
      )}`;
    case "search":
      return `${COIXA_BASE}/search?term=${encodeURIComponent(value)}`;
    default:
      return `${COIXA_BASE}/${net}`;
  }
}
