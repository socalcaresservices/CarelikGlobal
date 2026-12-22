// Readable dates and times for report screens, always in the AGENCY's time zone (never the browser's), never a raw ISO string. "Dec 21, 2026", "11:00 AM".
// A date-only value (YYYY-MM-DD, a service date) is a calendar day, not an instant: it is formatted as that day with no zone shift.
import { getAgencyTimeZone } from "@/lib/service-verification";

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const asDate = (v: unknown): Date | null => {
  if (v === null || v === undefined || v === "") return null;
  const d = v instanceof Date ? v : new Date(DATE_ONLY.test(String(v)) ? `${v}T12:00:00Z` : String(v));
  return Number.isNaN(d.getTime()) ? null : d;
};
export const isoLike = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2})?/.test(v);

export function reportDate(v: unknown): string {
  const d = asDate(v); if (!d) return "";
  const dateOnly = typeof v === "string" && DATE_ONLY.test(v);
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: dateOnly ? "UTC" : getAgencyTimeZone() }).format(d);
}
export function reportTime(v: unknown): string {
  const d = asDate(v); if (!d) return "";
  return new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: getAgencyTimeZone() }).format(d);
}
export const reportDateTime = (v: unknown): string => (asDate(v) ? `${reportDate(v)} ${reportTime(v)}` : "");
/** "9:00 AM – 11:00 AM"; the end alone when only it is known is not guessed. */
export const reportTimeRange = (a: unknown, b: unknown): string => (asDate(a) && asDate(b) ? `${reportTime(a)} – ${reportTime(b)}` : asDate(a) ? `${reportTime(a)} –` : "");
