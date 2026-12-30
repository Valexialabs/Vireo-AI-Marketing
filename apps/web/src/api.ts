// Thin client for the Vireo admin API. Every call goes through the same-origin
// session cookie; a 401 tells the app to show the sign-in screen.

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${url}`, {
    method,
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return null as T;
  if (res.status === 401) window.dispatchEvent(new Event("vireo:auth-required"));
  if (res.status === 403) window.dispatchEvent(new Event("vireo:forbidden"));
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new ApiError(res.status, data.error || `Request failed (${res.status})`);
  return data as T;
}

export const api = {
  get: <T = unknown>(u: string): Promise<T> => request<T>("GET", u),
  post: <T = unknown>(u: string, b: unknown = {}): Promise<T> => request<T>("POST", u, b),
  put: <T = unknown>(u: string, b: unknown): Promise<T> => request<T>("PUT", u, b),
  del: (u: string): Promise<null> => request<null>("DELETE", u),
};

/** The message of anything thrown (API errors, network failures). */
export const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

type Num = number | null | undefined;
export const pct = (x: Num, d = 1): string => (x == null || isNaN(x) ? "—" : `${(x * 100).toFixed(d)}%`);
export const signedPct = (x: Num, d = 1): string => (x == null || isNaN(x) ? "—" : `${x >= 0 ? "+" : ""}${(x * 100).toFixed(d)}%`);
export const num = (x: Num | string): string => (x == null ? "—" : Number(x).toLocaleString());
export const money = (x: Num): string => (x == null ? "—" : `$${Number(x).toLocaleString(undefined, { maximumFractionDigits: 0 })}`);
export const ago = (iso: string | null | undefined): string => {
  if (!iso) return "—";
  const t = new Date(iso.endsWith("Z") || iso.includes("T") ? iso : iso.replace(" ", "T") + "Z").getTime();
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
};
