const KEY = "greencompute_admin_api_key";
const BASE = (import.meta.env.VITE_API_BASE_URL ?? (import.meta.env.DEV ? "http://127.0.0.1:8000" : "")).replace(/\/$/, "");

export function getApiKey(): string {
  return sessionStorage.getItem(KEY) || "";
}
export function setApiKey(v: string) { sessionStorage.setItem(KEY, v.trim()); }
export function clearApiKey() { sessionStorage.removeItem(KEY); }
export function getBaseUrl() { return BASE; }

export async function apiGet<T>(path: string, params?: Record<string, string | number | boolean | undefined | null | (string | number | boolean)[]>): Promise<T> {
  const url = new URL(BASE + path);
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      if (v === undefined || v === null || v === "") continue;
      if (Array.isArray(v)) { for (const item of v) { if (item !== undefined && item !== null && item !== "") url.searchParams.append(k, String(item)); } continue; }
      url.searchParams.set(k, String(v));
    }
  }
  const key = getApiKey();
  const res = await fetch(url.toString(), {
    headers: key ? { "X-API-Key": key } : {},
  });
  if (res.status === 401) {
    clearApiKey();
    throw new Error("Unauthorized (invalid admin key)");
  }
  if (!res.ok) {
    const text = await res.text();
    throw new Error(text || `HTTP ${res.status}`);
  }
  return res.json() as Promise<T>;
}
