// Workforce: who can work which service, how much of their permitted week is already scheduled, and who is blocked. Built ONLY from existing server answers
// (caregivers, caregiver-services, caregiver-load, work-hour-policy, compliance/holds). Nothing here assigns anyone; the server still enforces overlap,
// the 8 h / 40 h policy and service approvals on every assignment.
import type { Caregiver } from "./care-team-admin";
import { addDays } from "./schedule-model";

export interface ApprovalLite { caregiverRecordId: string; serviceId: string; serviceName: string; state: string; effectiveFrom: string; effectiveUntil: string | null }
export interface LoadLite { caregiverRecordId: string; weekStart: string; scheduledMinutes: number | string; busiestDayMinutes: number | string; maxDailyMinutes: number | null; maxWeeklyMinutes: number | null; mode: "report" | "block" | null; overDaily: boolean; overWeekly: boolean }
export interface PolicyLite { applies: boolean; maxDailyMinutes?: number; maxWeeklyMinutes?: number }
export interface HoldLite { caregiverRecordId: string; reasons: Array<{ requirement: string; message: string }> }

/** Monday of the week containing `day` (YYYY-MM-DD). */
export function weekStartOf(day: string): string {
  const dow = new Date(`${day}T12:00:00Z`).getUTCDay();   // 0 = Sunday
  return addDays(day, -((dow + 6) % 7));
}

/** Services approved on `day`: state approved, started, and not ended. A revoked, expired or not-started approval never counts. */
export function approvedServices(approvals: readonly ApprovalLite[], caregiverRecordId: string, day: string): Array<{ serviceId: string; serviceName: string }> {
  const seen = new Map<string, string>();
  for (const a of approvals) {
    if (a.caregiverRecordId !== caregiverRecordId || a.state !== "approved") continue;
    if (a.effectiveFrom > day || (a.effectiveUntil !== null && a.effectiveUntil < day)) continue;
    seen.set(a.serviceId, a.serviceName);
  }
  return [...seen.entries()].map(([serviceId, serviceName]) => ({ serviceId, serviceName })).sort((a, b) => a.serviceName.localeCompare(b.serviceName));
}

export interface Capacity { scheduled: number; weeklyLimit: number | null; remaining: number | null; over: number; enforced: "blocks" | "reports" | "none"; busiestDay: number; dailyLimit: number | null }
/** Remaining permitted capacity for the week: the caregiver's own limit, else the agency policy, else none (shown "No limit set", never as unlimited hours). */
export function weekCapacity(load: LoadLite | undefined, policy: PolicyLite | undefined): Capacity {
  const scheduled = Number(load?.scheduledMinutes ?? 0);
  const own = load?.maxWeeklyMinutes ?? null;
  const fromPolicy = policy?.applies ? policy.maxWeeklyMinutes ?? null : null;
  const weeklyLimit = own ?? fromPolicy;
  const busiestDay = Number(load?.busiestDayMinutes ?? 0);
  const dailyLimit = load?.maxDailyMinutes ?? (policy?.applies ? policy.maxDailyMinutes ?? null : null);
  if (weeklyLimit === null) return { scheduled, weeklyLimit: null, remaining: null, over: 0, enforced: "none", busiestDay, dailyLimit };
  const remaining = weeklyLimit - scheduled;
  return { scheduled, weeklyLimit, remaining, over: Math.max(-remaining, 0), enforced: own !== null ? (load?.mode === "block" ? "blocks" : "reports") : "blocks", busiestDay, dailyLimit };
}

export interface WorkforceRow {
  caregiverRecordId: string; caregiverCode: string; name: string; status: Caregiver["status"]; duplicateName: boolean;
  services: Array<{ serviceId: string; serviceName: string }>; capacity: Capacity; hold: HoldLite | null;
}
export function workforceRows(caregivers: readonly Caregiver[], approvals: readonly ApprovalLite[], load: readonly LoadLite[], policy: PolicyLite | undefined, holds: readonly HoldLite[], today: string, nameOf: (c: Caregiver) => string): WorkforceRow[] {
  const week = weekStartOf(today);
  return caregivers.map((c) => ({
    caregiverRecordId: c.caregiverRecordId, caregiverCode: c.caregiverCode, name: nameOf(c), status: c.status, duplicateName: !!c.duplicateName,
    services: approvedServices(approvals, c.caregiverRecordId, today),
    capacity: weekCapacity(load.find((l) => l.caregiverRecordId === c.caregiverRecordId && l.weekStart.slice(0, 10) === week), policy),
    hold: holds.find((h) => h.caregiverRecordId === c.caregiverRecordId) ?? null,
  }));
}

export interface WorkforceFilters { text: string; serviceId: string; status: string; hasCapacity: boolean; complianceIssue: boolean }
export function filterWorkforce(rows: readonly WorkforceRow[], f: WorkforceFilters): WorkforceRow[] {
  const needle = f.text.trim().toLowerCase();
  return rows.filter((r) =>
    (!needle || `${r.name} ${r.caregiverCode}`.toLowerCase().includes(needle)) &&
    (f.serviceId === "all" || r.services.some((s) => s.serviceId === f.serviceId)) &&
    (f.status === "all" || r.status === f.status) &&
    (!f.hasCapacity || r.capacity.remaining === null || r.capacity.remaining > 0) &&
    (!f.complianceIssue || r.hold !== null));
}
