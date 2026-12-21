// KPI figures for the Dashboard, computed from the SAME per-client rows as the Client utilisation table, so a card always equals the table's total.
import type { ClientUtilRow } from "./client-utilisation-model";
import { approvedServices, type ApprovalLite } from "./workforce-model";

export interface KpiTotals { authorized: number; verified: number; billable: number; reserved: number; left: number; unused: number; availNow: number; over: number; utilisation: number | null }
export function kpiTotals(rows: readonly ClientUtilRow[]): KpiTotals {
  const t = { authorized: 0, verified: 0, billable: 0, reserved: 0, left: 0, unused: 0, availNow: 0, over: 0 };
  for (const r of rows) { t.authorized += r.authorized; t.verified += r.verified; t.billable += r.billable; t.reserved += r.reserved; t.left += r.left; t.unused += r.unused; t.availNow += r.availNow; t.over += r.over; }
  return { ...t, utilisation: t.authorized > 0 ? t.verified / t.authorized : null };
}
/** Caregivers who are active and approved for two or more services today. Qualification, employment status and eligibility stay separate: this counts approvals only. */
export function multiServiceCount(caregivers: ReadonlyArray<{ caregiverRecordId: string; status: string }>, approvals: readonly ApprovalLite[], today: string): number {
  return caregivers.filter((c) => c.status === "active" && approvedServices(approvals, c.caregiverRecordId, today).length >= 2).length;
}
