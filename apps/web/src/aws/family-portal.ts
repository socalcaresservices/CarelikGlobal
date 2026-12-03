// The Family Portal's rules, kept apart from the screen so they are tested on their own: coverage wording, the 48-hour risk rule,
// the next-7-days summary, and the 8-hour request limit (the server and database enforce the same limit).
export const MAX_REQUEST_HOURS = 8;
export const MAX_REQUEST_MESSAGE = "Maximum request length is 8 hours.";
const HOUR = 3_600_000;

export type FamilyCoverage = "covered" | "not_covered" | "cancelled";
export type FamilyVisit = { startsAt: string; endsAt: string; coverage: FamilyCoverage; caregiverFirstName: string | null };

/** A visit that is not covered and starts within 48 hours: the family must see it first. */
export const isUrgentVisit = (v: FamilyVisit, now: number) => v.coverage === "not_covered" && new Date(v.startsAt).getTime() <= now + 48 * HOUR;

/** Urgent visits first (soonest first), then everything else by start time. */
export function orderVisits(list: FamilyVisit[], now: number): FamilyVisit[] {
  const byStart = (a: FamilyVisit, b: FamilyVisit) => new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime();
  const urgent = list.filter((v) => isUrgentVisit(v, now)).sort(byStart);
  return [...urgent, ...list.filter((v) => !isUrgentVisit(v, now)).sort(byStart)];
}

/** "Next 7 days": cancelled visits are not counted; a visit counts as covered only when a caregiver is assigned. */
export function coverageSummary(list: FamilyVisit[], now: number): { total: number; covered: number } {
  const inWindow = list.filter((v) => v.coverage !== "cancelled" && new Date(v.startsAt).getTime() < now + 7 * 24 * HOUR);
  return { total: inWindow.length, covered: inWindow.filter((v) => v.coverage === "covered").length };
}

const pad = (n: number) => String(n).padStart(2, "0");
/** A Date as the "YYYY-MM-DDTHH:mm" value a datetime-local input uses (the browser's local time). */
export const toLocalInput = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

/** The latest end time the form accepts for a start time (8 hours later); "" while the start is empty or invalid. */
export function latestEnd(startLocal: string): string {
  const start = new Date(startLocal);
  return startLocal && !Number.isNaN(start.getTime()) ? toLocalInput(new Date(start.getTime() + MAX_REQUEST_HOURS * HOUR)) : "";
}

/** True when both times are set and the request is longer than 8 hours (end − start > 8 hours). */
export function requestTooLong(startLocal: string, endLocal: string): boolean {
  const start = new Date(startLocal).getTime(), end = new Date(endLocal).getTime();
  return Boolean(startLocal && endLocal) && !Number.isNaN(start) && !Number.isNaN(end) && end - start > MAX_REQUEST_HOURS * HOUR;
}
