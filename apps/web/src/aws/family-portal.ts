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

export type FamilyRequestStage = "reviewing" | "finding" | "confirmed" | "declined" | "cancelled" | "closed";
export type FamilyRequestProgress = { stage: FamilyRequestStage; label: string; detail: string };
/**
 * What a family reads about one request, in plain words (the same states staff see, R55, minus staff jargon). A request is "Confirmed" only when a
 * caregiver is assigned (status "assigned"); agency approval alone never reads as scheduled. "filled" and "closed" are not claimed as confirmed.
 * Timeline for the screen (owner F5): Submitted -> Under review -> Finding a caregiver -> Confirmed, or Declined / Cancelled / Unable to fulfil.
 */
export function familyRequestProgress(r: { status: string; decision?: string | null; decisionReason?: string | null }): FamilyRequestProgress {
  if (r.decision === "rejected") return { stage: "declined", label: "Declined", detail: r.decisionReason?.trim() || "The agency could not accept this request." };
  if (r.status === "client_cancelled") return { stage: "cancelled", label: "Cancelled", detail: "This request was cancelled." };
  if (r.status === "assigned") return { stage: "confirmed", label: "Confirmed", detail: "A caregiver is assigned to this visit." };
  if (r.status === "closed") return { stage: "closed", label: "Unable to fulfil", detail: "The agency was unable to fulfil this request. Contact the agency if you have questions." };
  if (r.status === "filled") return { stage: "closed", label: "Closed", detail: "This request is closed. Contact the agency if you have questions." };
  if (r.decision === "approved" || r.status === "offering" || r.status === "accepted_pending_assignment" || r.status === "coverage_needed")
    return { stage: "finding", label: "Finding a caregiver", detail: "The agency accepted your request and is finding a caregiver. It is not scheduled yet." };
  return { stage: "reviewing", label: "Under review", detail: "The agency has your request and is reviewing it." };
}

/** The four steps shown for an open or confirmed request; a declined, cancelled or closed request shows its own end state instead. */
export const REQUEST_STEPS = ["Submitted", "Under review", "Finding a caregiver", "Confirmed"] as const;
/** How many of the four steps are done (Submitted is always done). 0 for an end state that is not a step. */
export function requestStepsDone(stage: FamilyRequestStage): number {
  return stage === "reviewing" ? 2 : stage === "finding" ? 3 : stage === "confirmed" ? 4 : 0;
}

/** Minutes as "12 h 30 min" for the hours bar (never negative; whole minutes). */
export function formatMinutes(minutes: number | string | null | undefined): string {
  const m = Math.max(0, Math.round(Number(minutes) || 0));
  const h = Math.floor(m / 60), r = m % 60;
  return h && r ? `${h} h ${r} min` : h ? `${h} h` : `${r} min`;
}

/** 0141: how an authorised family member is related to the client. The relationship never grants the right to sign: the agency ticks that separately. */
export const FAMILY_RELATIONSHIPS = [
  ["client_self", "Client (self)"], ["mother", "Mother"], ["father", "Father"], ["legal_guardian", "Legal guardian"], ["authorised_representative", "Authorised representative"], ["other", "Other — specify"],
] as const;
export type FamilyRelationship = (typeof FAMILY_RELATIONSHIPS)[number][0];
/** The words shown for a relationship; "Not set" for a person added before relationships were recorded; the agency's own words for "Other". */
export function relationshipLabel(relationship: string | null | undefined, other?: string | null): string {
  if (!relationship) return "Not set";
  if (relationship === "other") return other?.trim() ? `Other: ${other.trim()}` : "Other";
  return FAMILY_RELATIONSHIPS.find(([k]) => k === relationship)?.[1] ?? "Not set";
}

/** 0142: Visit History filter by signature state. */
export type SignatureFilter = "all" | "needs" | "signed";
export const FILTERS: Array<[SignatureFilter, string]> = [["all", "All visits"], ["needs", "Needs signature"], ["signed", "Signed"]];
export const matchesFilter = (state: string | undefined, filter: SignatureFilter) => filter === "all" || (filter === "needs" ? state === "needs_signature" : state === "signed");
