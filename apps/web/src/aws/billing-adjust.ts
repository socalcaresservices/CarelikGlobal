// Pure helpers for the billing review panel (0168): local times in the agency's time zone, and when a reason is required.
// The server decides everything that matters; these only keep the form honest and readable.

/** "2:46 PM" for an instant, in the agency's time zone. */
export function clockText(iso: string | null | undefined, tz: string): string {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" }).format(new Date(iso));
}

/** "14:46" (24-hour, for a time input) for an instant, in the agency's time zone. */
export function timeInputValue(iso: string | null | undefined, tz: string): string {
  if (!iso) return "";
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return `${p.hour}:${p.minute}`;
}

/** The instant for a service date ("2026-12-26") and a local time ("14:46") in the agency's time zone. */
export function zonedToIso(date: string, hm: string, tz: string): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const [hh, mm] = hm.split(":").map(Number) as [number, number];
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(guess)).map((x) => [x.type, x.value]));
  const asUtc = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute));
  return new Date(guess - (asUtc - guess)).toISOString();
}

/** Minutes between a local start and end on the service date (an end at or before the start is the next day). */
export function minutesBetween(date: string, start: string, end: string, tz: string): number | null {
  if (!start || !end) return null;
  const s = new Date(zonedToIso(date, start, tz)).getTime();
  let e = new Date(zonedToIso(date, end, tz)).getTime();
  if (e <= s) e += 24 * 3600 * 1000;
  return Math.round((e - s) / 60000);
}

/** The server needs a reason when the billing time is not the eligible time, or the visit is short or ran longer than scheduled. */
export function reasonRequired(billingMinutes: number, eligibleMinutes: number, shortVisit: boolean, exceedsScheduled: boolean): boolean {
  return billingMinutes !== eligibleMinutes || shortVisit || exceedsScheduled;
}
