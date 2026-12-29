// Arabic uses Arabic words with Latin digits, which match the figures in exports and in the rest of the screen
const tag = (l: string) => (l === "ar" ? "ar-EG-u-nu-latn" : "en-GB");
/** Locale/currency/timezone-aware formatting; never hard-code symbols or formats in components. */
export function money(v: unknown, currency = "EGP", locale = "en", compact = false) {
  const n = typeof v === "number" ? v : Number(v?.toString() ?? 0);
  return new Intl.NumberFormat(tag(locale), { style: "currency", currency, minimumFractionDigits: 0, maximumFractionDigits: compact ? 1 : 0, notation: compact ? "compact" : "standard" }).format(n);
}
export function num(v: unknown, digits = 0) { return new Intl.NumberFormat("en-GB", { maximumFractionDigits: digits }).format(Number(v?.toString() ?? 0)); }
export function date(d: Date | string | null | undefined, tz = "Africa/Cairo", locale = "en") {
  if (!d) return "—";
  return new Intl.DateTimeFormat(tag(locale), { day: "2-digit", month: "short", year: "numeric", timeZone: tz }).format(new Date(d));
}
export function dateTime(d: Date | string | null | undefined, tz = "Africa/Cairo", locale = "en") {
  if (!d) return "—";
  return new Intl.DateTimeFormat(tag(locale), { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: tz }).format(new Date(d));
}
export function ago(d: Date | string, locale = "en") {
  const s = (Date.now() - new Date(d).getTime()) / 1000; const ar = locale === "ar";
  if (s < 60) return ar ? "الآن" : "just now"; if (s < 3600) return ar ? `منذ ${Math.floor(s / 60)} د` : `${Math.floor(s / 60)}m ago`; if (s < 86400) return ar ? `منذ ${Math.floor(s / 3600)} س` : `${Math.floor(s / 3600)}h ago`;
  return ar ? `منذ ${Math.floor(s / 86400)} ي` : `${Math.floor(s / 86400)}d ago`;
}
export const minutes = (m: number | null | undefined, locale = "en") => { if (m == null) return "—"; const [H, M] = locale === "ar" ? [" س", " د"] : ["h", "m"]; return m >= 60 ? `${Math.floor(m / 60)}${H}${m % 60 ? ` ${m % 60}${M}` : ""}` : `${m}${M}`; };
