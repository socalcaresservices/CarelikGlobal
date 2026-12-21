// The ONE list of reports. Every report that already exists is listed once, under one of six groups, with the same permission its own page applies.
// Nothing is duplicated or moved: each entry links to the existing page. Exports (CSV / Excel / Print) stay on the page that shows the rows.
export type ReportGroup = "Hours & authorizations" | "Visits & verification" | "Billing" | "Scheduling & coverage" | "Staff & compliance" | "Audit & exports";
export const REPORT_GROUPS: readonly ReportGroup[] = ["Hours & authorizations", "Visits & verification", "Billing", "Scheduling & coverage", "Staff & compliance", "Audit & exports"];
export interface ReportEntry { id: string; group: ReportGroup; title: string; what: string; to: string; exports: boolean; allowed: (can: (permission: string) => boolean) => boolean }

const any = (...p: string[]) => (can: (x: string) => boolean) => p.some(can);
const V = "/service-verification/reports";
export const REPORTS: readonly ReportEntry[] = [
  { id: "hours", group: "Hours & authorizations", title: "Hours by service and authorization", what: "Authorized, worked, confirmed, billable, reserved and hours left, with the authorization rows behind every total.", to: "/reporting?tab=hours", exports: true, allowed: any("visits.read") },
  { id: "util-month", group: "Hours & authorizations", title: "Utilisation by month", what: "Month-by-month authorised, worked, billable-eligible, billing-approved, over-limit and unused hours.", to: "/?tab=trends", exports: true, allowed: any("visits.read") },
  { id: "util-client", group: "Hours & authorizations", title: "Client utilisation", what: "Each client's hours for the month, service by service, with a link to the client's calendar.", to: "/?tab=utilisation", exports: true, allowed: any("visits.read") },
  { id: "reconciliation", group: "Hours & authorizations", title: "Monthly reconciliation per client", what: "Each client and authorization for the month, from authorized to billed.", to: `${V}?view=reconciliation`, exports: true, allowed: any("visits.read") },
  { id: "worklist", group: "Hours & authorizations", title: "Authorization worklist", what: "Authorizations that need attention: ending, nearly used or over the limit.", to: "/authorizations/worklist", exports: true, allowed: any("shifts.manage", "visits.manage") },
  { id: "visits", group: "Visits & verification", title: "Visits", what: "Every visit with its verification and review state.", to: `${V}?view=visits`, exports: true, allowed: any("visits.read") },
  { id: "overview", group: "Visits & verification", title: "Visits overview", what: "Totals and trends for visits in a period.", to: `${V}?view=overview`, exports: true, allowed: any("visits.read") },
  { id: "exceptions", group: "Visits & verification", title: "Visits to review", what: "Visits that need a person's decision.", to: `${V}?view=exceptions`, exports: true, allowed: any("visits.read") },
  { id: "corrections", group: "Visits & verification", title: "Correction history", what: "Corrections made to visits, with who and why.", to: `${V}?view=corrections`, exports: true, allowed: any("visits.read") },
  { id: "caregiver", group: "Visits & verification", title: "Visits by caregiver", what: "A caregiver's visits and hours.", to: `${V}?view=caregiver`, exports: true, allowed: any("visits.read") },
  { id: "billing-readiness", group: "Billing", title: "Billing readiness", what: "What is ready for approval, waiting, or needs correction. Nothing is billed automatically.", to: "/reporting?tab=billing", exports: true, allowed: any("billing.visits.read") },
  { id: "billing-review", group: "Billing", title: "Billing review", what: "Visits ready for a person to approve for billing.", to: "/billing-review", exports: false, allowed: any("billing.visits.read") },
  { id: "calendar", group: "Scheduling & coverage", title: "Calendar", what: "Shifts by day, week or month.", to: `${V}?view=calendar`, exports: true, allowed: any("visits.read") },
  { id: "client-schedule", group: "Scheduling & coverage", title: "Client schedule", what: "One client's shifts, with caregivers and totals.", to: "/reports/client-schedule", exports: true, allowed: any("shifts.manage", "visits.read") },
  { id: "workforce", group: "Scheduling & coverage", title: "Workforce and unfilled shifts", what: "Unfilled shifts with eligible caregivers, approved services and remaining weekly capacity.", to: "/?tab=workforce", exports: false, allowed: any("shifts.manage", "visits.manage") },
  { id: "coverage", group: "Scheduling & coverage", title: "Coverage readiness", what: "Upcoming shifts that are blocked or at risk.", to: "/coverage-readiness", exports: true, allowed: any("shifts.manage") },
  { id: "performance", group: "Scheduling & coverage", title: "Agency performance", what: "Shifts covered, call-outs, cancellations and no-shows for a month.", to: "/reporting?tab=performance", exports: false, allowed: any("shifts.manage", "visits.manage") },
  { id: "compliance", group: "Staff & compliance", title: "Compliance holds", what: "Caregivers on hold and the shifts at risk.", to: "/compliance", exports: true, allowed: any("readiness.read") },
  { id: "documents", group: "Staff & compliance", title: "Staff documents", what: "Document status by person and what is expiring.", to: "/documents", exports: true, allowed: any("documents.read") },
  { id: "care-team", group: "Staff & compliance", title: "Care team", what: "Caregivers, status and readiness.", to: "/care-team", exports: true, allowed: any("visits.read") },
  { id: "exports", group: "Audit & exports", title: "Export history", what: "Who exported what and when.", to: "/reporting?tab=exports", exports: false, allowed: any("reports.export") },
  { id: "audit", group: "Audit & exports", title: "Audit evidence", what: "Recorded changes with who, when and why.", to: "/reporting?tab=audit", exports: false, allowed: any("organization.update") },
];

export function visibleReports(can: (permission: string) => boolean, text: string): ReportEntry[] {
  const needle = text.trim().toLowerCase();
  return REPORTS.filter((r) => r.allowed(can) && (!needle || `${r.title} ${r.what} ${r.group}`.toLowerCase().includes(needle)));
}

export interface Totals { authorized: number; billable: number }
/** Dashboard source (utilisation report) versus Reports source (monthly chain). They must agree; any difference is shown, never hidden. */
export function reconcile(dashboard: Totals, reports: Totals): { authorizedDiff: number; billableDiff: number; agrees: boolean } {
  const authorizedDiff = dashboard.authorized - reports.authorized, billableDiff = dashboard.billable - reports.billable;
  return { authorizedDiff, billableDiff, agrees: authorizedDiff === 0 && billableDiff === 0 };
}
