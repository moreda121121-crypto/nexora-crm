import type { Locale } from "./i18n";

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
    this.code = message;
  }
}

function csrfToken(): string {
  const match = document.cookie.match(/(?:^|; )nx_csrf=([^;]+)/);
  return match ? decodeURIComponent(match[1]) : "";
}

// A place is opened under /p/<slug>/, so every call it makes has to carry that
// prefix or it would land on the original workspace instead of its own database.
// On the original workspace the prefix is empty and nothing changes.
export const PLACE_BASE = (() => {
  if (typeof window === "undefined") return "";
  const m = window.location.pathname.match(/^\/p\/[a-z0-9-]+(?=\/|$)/);
  return m ? m[0] : "";
})();

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const url = path.startsWith("/") && PLACE_BASE ? PLACE_BASE + path : path;
  const method = (init.method || "GET").toUpperCase();
  const headers: Record<string, string> = {};
  if (init.body) headers["content-type"] = "application/json";
  if (method !== "GET" && method !== "HEAD") headers["x-nexora-csrf"] = csrfToken();
  const res = await fetch(url, {
    credentials: "same-origin",
    ...init,
    headers,
  });
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) throw new ApiError(data?.error || `http_${res.status}`, res.status);
  return data as T;
}

export const api = {
  get: <T,>(path: string) => request<T>(path),
  post: <T,>(path: string, body?: unknown) =>
    request<T>(path, { method: "POST", body: body === undefined ? undefined : JSON.stringify(body) }),
  patch: <T,>(path: string, body?: unknown) =>
    request<T>(path, { method: "PATCH", body: JSON.stringify(body ?? {}) }),
  del: <T,>(path: string) => request<T>(path, { method: "DELETE" }),
  download: async (path: string, filename: string) => {
    const res = await fetch(path, { credentials: "same-origin" });
    if (!res.ok) throw new ApiError(`http_${res.status}`, res.status);
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  },
};

// Arabic text with Western digits: the user reads and writes 0-9, so keep the
// Arabic locale but force the Latin numbering system.
const AR_NUM = "ar-EG-u-nu-latn";

// Half a pound is real money at a till, so a value that lands on piastres keeps
// them: 177.50 prints as 177.50 and 1,775 prints as 1,775. Everything that shows
// money - the screen, the saved invoice and the 80 mm receipt - goes through this
// one formatter, so the paper cannot disagree with the screen by a piastre.
export const money = (value: number | string | null | undefined, currency = "EGP", locale: Locale = "en") => {
  const n = Math.round((Number(value ?? 0) + Number.EPSILON) * 100) / 100;
  const hasPiastres = Math.abs(n - Math.round(n)) >= 0.005;
  const digits = hasPiastres ? 2 : 0;
  const tag = locale === "ar" ? AR_NUM : "en-EG";
  try {
    return new Intl.NumberFormat(tag, {
      style: "currency",
      currency,
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(n);
  } catch {
    return `${currency} ${n.toFixed(digits)}`;
  }
};

export const num = (value: number | string | null | undefined, locale: Locale = "en") =>
  Number(value ?? 0).toLocaleString(locale === "ar" ? AR_NUM : "en-US");

export const pct = (value: number) => `${Math.round(value)}%`;

export const fmtDate = (iso: string | null | undefined, locale: Locale = "en", opts?: Intl.DateTimeFormatOptions) => {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat(locale === "ar" ? AR_NUM : "en-GB", opts ?? { day: "numeric", month: "short", year: "numeric" }).format(d);
};

export const fmtTime = (iso: string, locale: Locale = "en") =>
  new Intl.DateTimeFormat(locale === "ar" ? AR_NUM : "en-GB", { hour: "2-digit", minute: "2-digit" }).format(new Date(iso));

export const relTime = (iso: string | null | undefined, locale: Locale = "en") => {
  if (!iso) return "—";
  const then = new Date(iso).getTime();
  const diff = Date.now() - then;
  const mins = Math.round(diff / 60000);
  const rtf = new Intl.RelativeTimeFormat(locale === "ar" ? AR_NUM : "en", { numeric: "auto" });
  if (Math.abs(mins) < 60) return rtf.format(-mins, "minute");
  const hours = Math.round(mins / 60);
  if (Math.abs(hours) < 24) return rtf.format(-hours, "hour");
  const days = Math.round(hours / 24);
  if (Math.abs(days) < 30) return rtf.format(-days, "day");
  return fmtDate(iso, locale);
};

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");

export const isoDay = (d: Date) => {
  const x = new Date(d);
  x.setMinutes(x.getMinutes() - x.getTimezoneOffset());
  return x.toISOString().slice(0, 10);
};

export const dateInputValue = (d: Date) => {
  const x = new Date(d);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}T${pad(x.getHours())}:${pad(x.getMinutes())}`;
};
