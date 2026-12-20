const API_BASE = import.meta.env.VITE_API_BASE ?? "";
const ADMIN_KEY = import.meta.env.VITE_ADMIN_API_KEY ?? "";

export async function api<T>(path: string): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: { "X-API-Key": ADMIN_KEY },
  });
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
  return res.json() as Promise<T>;
}
