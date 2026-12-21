// "Planned usage" (owner decision 1, 2026-12-21). Pure helpers for the screen; every figure comes from GET /v1/utilisation (database function get_monthly_utilisation, 0147).
// Rules kept here in words, not recomputed: an authorisation is the MAXIMUM allocation, not a requirement; the seven measures are separate (authorised, planned, scheduled/reserved, worked,
// verified-delivered, billable, remaining); at-risk and behind-pace are judged against the PLANNED target only; with no planned target the screen shows the remaining authorised time and
// potential unused capacity and never calls the client behind. Everything is advisory.
export interface UtilRow {
  clientId: string; clientCode: string; clientName?: string | null; duplicateName?: boolean | null; serviceId: string; serviceName: string; authorizationLineageId: string | null;
  authorizedMinutes: number; plannedMinutes: number | null; planPattern: string | null; hasPlannedTarget: boolean;
  scheduledAheadMinutes: number; needsReconciliationMinutes: number; workedMinutes: number; verifiedDeliveredMinutes: number; billableMinutes: number;
  hoursLeftMinutes: number; expectedByNowMinutes: number | null; paceGapMinutes: number | null; projectedMinutes: number; projectedUnusedMinutes: number | null; projectedUtilisationPercent: number | null;
  lastCheckpointDay: number | null; nextCheckpointDay: number | null; checkpointReached: boolean; monthClosed: boolean;
  unsignedVisitCount: number; reviewVisitCount: number; status: string; needsAttention: boolean; attentionReasons: string[];
}
export interface UtilSettings { checkpointDays: number[]; atRiskPercent: number; behindPacePercent: number; isDefault: boolean }

export const STATUS_WORDS: Record<string, string> = {
  on_track: "On track", at_risk: "At risk", behind_pace: "Behind pace", no_planned_target: "No planned target", monitoring: "Monitoring (before first checkpoint)",
  not_started: "Month not started", month_closed: "Month closed", over_authorization: "Over authorisation", projected_over: "Projected over authorisation", no_authorized_time: "No authorised time",
};
export const REASON_WORDS: Record<string, string> = {
  over_authorization: "Worked more than authorised", projected_over: "On pace to exceed the authorisation", at_risk: "Projected delivery is below the planned target", behind_pace: "Delivery is behind the planned pace",
  unsigned_visits: "Visits waiting for a signature", visits_in_review: "Visits in review", needs_reconciliation: "Scheduled time that still needs reconciling",
};
export const statusWord = (s: string) => STATUS_WORDS[s] ?? s;
export const reasonWord = (s: string) => REASON_WORDS[s] ?? s;

/** Signed duration for a pace gap: "+1 hr 30 min" ahead of pace, "−2 hr" behind. */
export function signedDuration(minutes: number | null | undefined, format: (m: number) => string): string {
  if (minutes === null || minutes === undefined) return "—";
  if (minutes === 0) return format(0);
  return `${minutes > 0 ? "+" : "−"}${format(Math.abs(minutes))}`;
}
export const percentText = (p: number | null | undefined) => (p === null || p === undefined ? "—" : `${p}%`);
export const defaultMonth = (now = new Date()) => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
/** Minutes from an hours field ("12", "12.5"); null for empty (clears the target); NaN-safe: returns undefined when the text is not a valid amount. */
export function minutesFromHours(text: string): number | null | undefined {
  const t = text.trim();
  if (t === "") return null;
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return undefined;
  const m = Math.round(Number(t) * 60);
  return m >= 0 && m <= 100000 ? m : undefined;
}
export const hoursText = (minutes: number | null | undefined) => (minutes === null || minutes === undefined ? "" : String(Math.round((minutes / 60) * 100) / 100));
