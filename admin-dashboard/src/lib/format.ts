export function fmtWh(wh: number) {
  if (!Number.isFinite(wh)) return "-";
  return wh.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " Wh";
}

export function fmtGrams(g: number) {
  if (!Number.isFinite(g)) return "-";
  if (Math.abs(g) >= 1000) return (g / 1000).toFixed(2) + " kg";
  if (Math.abs(g) >= 1) return g.toFixed(2) + " g";
  if (g === 0) return "0 g";
  return (g * 1000).toFixed(1) + " mg";
}

export function ago(value: string | null | undefined) {
  if (!value) return "Never";
  const s = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 1000));
  if (s < 5) return "Just now";
  if (s < 60) return s + "s ago";
  const m = Math.floor(s / 60);
  if (m < 60) return m + " min ago";
  const h = Math.floor(m / 60);
  if (h < 24) return h + " hr ago";
  return Math.floor(h / 24) + " d ago";
}

export function fmtDate(value: string | null | undefined) {
  return value ? new Date(value).toLocaleString() : "-";
}

export function fmtDateTime(value: string | null | undefined) {
  if (!value) return "-";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "-";
  return d.toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

export function fmtDateTimeFull(value: string | null | undefined) {
  if (!value) return "-";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "-";
  return d.toLocaleString([], { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit" });
}

export function shortId(value: string, n = 8) {
  if (!value) return "";
  return value.length > n + 2 ? `${value.slice(0, n)}…` : value;
}
