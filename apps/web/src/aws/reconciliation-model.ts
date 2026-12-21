// Automated reconciliation between the views a manager compares: Dashboard (utilisation report), Client utilisation / Reports (monthly chain),
// Authorisations (worklist) and Scheduling. Two kinds of check, never mixed:
//   "agree"     the two views measure the SAME thing, so a difference is a fault and is shown, never hidden.
//   "explained" the two views measure DIFFERENT things; both numbers and the reason are shown, no pass or fail is claimed.
// Every check names where its supporting records are.
import type { UtilisationRow } from "./aws-workspace";
import type { ChainRow } from "./monthly-chain-report";
import { clientRows } from "./client-utilisation-model";
import { kpiTotals } from "./dashboard-kpi-model";
import type { WorklistRow } from "./authorization-worklist-data";

export type CheckKind = "agree" | "explained";
export type CheckStatus = "agrees" | "differs" | "unavailable" | "info";
export interface Check { id: string; kind: CheckKind; unit?: "count"; title: string; left: { label: string; value: number | null; to: string }; right: { label: string; value: number | null; to: string }; status: CheckStatus; diff: number | null; why: string }
export interface Inputs {
  month: string;
  dash: readonly UtilisationRow[] | null;
  chain: readonly ChainRow[] | null;
  worklist: readonly WorklistRow[] | null;   // null = not available in this environment
  shiftMinutes: number | null;               // assigned, not cancelled shifts that start in the month; null = could not be read
  tier: { urgent: number; actionNeeded: number | null; partial: boolean } | null;
}
const n = (v: number | null | undefined) => Number(v ?? 0);
const sum = <T,>(xs: readonly T[], f: (x: T) => number) => xs.reduce((t, x) => t + f(x), 0);

function agree(id: string, title: string, left: Check["left"], right: Check["right"], why: string): Check {
  if (left.value === null || right.value === null) return { id, kind: "agree", title, left, right, status: "unavailable", diff: null, why: `${why} One side could not be read, so nothing is assumed to agree.` };
  const diff = left.value - right.value;
  return { id, kind: "agree", title, left, right, status: diff === 0 ? "agrees" : "differs", diff, why };
}

export function buildChecks(i: Inputs): Check[] {
  const hours = `/reporting?tab=hours`;
  const dash = i.dash, chain = i.chain;
  const dTot = dash ? { authorized: sum(dash, (r) => n(r.authorizedMinutes)), worked: sum(dash, (r) => n(r.workedMinutes)), billable: sum(dash, (r) => n(r.hoursBillableMinutes ?? r.billableMinutes)), left: sum(dash, (r) => n(r.hoursLeftMinutes ?? r.remainingMinutes)), reserved: sum(dash, (r) => n(r.hoursReservedMinutes ?? r.reservedMinutes ?? r.scheduledMinutes)) } : null;
  const cTot = chain ? { authorized: sum(chain, (r) => n(r.authorizedMinutes)), worked: sum(chain, (r) => n(r.workedMinutes)), billable: sum(chain, (r) => n(r.hoursBillableMinutes ?? r.billableMinutes)), verified: sum(chain, (r) => n(r.confirmedMinutes)) } : null;
  const table = chain ? kpiTotals(clientRows(chain, "all")) : null;
  const dashL = (label: string, v: number | undefined) => ({ label: `Dashboard: ${label}`, value: dTot ? (v ?? null) : null, to: "/?tab=operations" });
  const reportR = (label: string, v: number | undefined) => ({ label: `Reports: ${label}`, value: cTot ? (v ?? null) : null, to: `${hours}&rows=authorized` });
  const out: Check[] = [
    agree("dash-auth", "Authorised: Dashboard and Reports", dashL("Authorised", dTot?.authorized), reportR("Authorised", cTot?.authorized), "Both add every authorization in force in the month."),
    agree("dash-worked", "Worked Hours: Dashboard and Reports", dashL("Worked Hours", dTot?.worked), { ...reportR("Worked Hours", cTot?.worked), to: `${hours}&rows=worked` }, "Both add recorded time on visits in the month."),
    agree("dash-billable", "Billable Hours: Dashboard and Reports", dashL("Billable Hours", dTot?.billable), { ...reportR("Billable Hours", cTot?.billable), to: `${hours}&rows=billable` }, "Both use the 0079 Billable bucket."),
    agree("table-auth", "Authorised: Client utilisation table and Reports", { label: "Client utilisation: Authorised", value: table ? table.authorized : null, to: "/?tab=utilisation" }, reportR("Authorised", cTot?.authorized), "The client table is the Reports rows grouped by client and service, so the totals must match."),
    agree("table-verified", "Verified Hours: Client utilisation table and Reports", { label: "Client utilisation: Verified Hours", value: table ? table.verified : null, to: "/?tab=utilisation" }, { label: "Reports: confirmed time", value: cTot?.verified ?? null, to: `${hours}&rows=confirmed` }, "Verified Hours are the Reports' confirmed time."),
  ];
  if (i.worklist === null) out.push({ id: "worklist-auth", kind: "agree", title: "Authorised: Authorisations worklist and Reports", left: { label: "Worklist: Authorised", value: null, to: "/authorizations/worklist" }, right: reportR("Authorised", cTot?.authorized), status: "unavailable", diff: null, why: "The authorisations worklist is not available in this environment yet, so this check cannot run." });
  else out.push(agree("worklist-auth", "Authorised: Authorisations worklist and Reports", { label: "Worklist: Authorised", value: sum(i.worklist, (r) => n(r.authorizedMinutes)), to: "/authorizations/worklist" }, reportR("Authorised", cTot?.authorized), "The worklist lists each authorization in force in the month with its monthly authorised time. A difference usually means an authorization with no hours row, or one that starts or ends mid-month; open both lists to see which."));
  out.push({ ...agree("tier", "Action needed: Urgent tier and the Dashboard headline", { label: "Urgent tier (Dashboard, Schedule)", value: i.tier ? i.tier.urgent : null, to: "/action-needed?tier=urgent" }, { label: "Server action-needed count", value: i.tier ? i.tier.actionNeeded : null, to: "/action-needed" }, i.tier?.partial ? "More items exist than one page returns, so the tier count is a lower bound; a difference is expected." : "Both count critical and urgent open items."), unit: "count" });
  const diffTier = out[out.length - 1]!;
  if (i.tier?.partial && diffTier.status === "differs") diffTier.status = "info";
  // Different measures: shown side by side with the reason.
  out.push({ id: "sched-reserved", kind: "explained", title: "Scheduling and Reports: shifts versus reserved hours", left: { label: "Scheduling: non-cancelled shifts this month", value: i.shiftMinutes, to: "/schedule" }, right: { label: "Reports: Scheduled / reserved", value: table ? table.reserved : null, to: `${hours}&rows=reserved` }, status: "info", diff: null,
    why: "Different things. Scheduling adds every non-cancelled shift in the month, including unfilled shifts, shifts already reconciled to a visit and shifts with no authorization. Reserved hours are only the time still held against an authorization (shifts ahead, under way, or ended awaiting reconciliation). The two are not expected to be equal." });
  out.push({ id: "left-unused", kind: "explained", title: "Dashboard Available versus Historical unused", left: { label: "Dashboard: Hours left (this month)", value: dTot ? dTot.left : null, to: `${hours}&rows=left` }, right: { label: "Utilisation by month (Trends)", value: null, to: "/?tab=trends" }, status: "info", diff: null,
    why: "Hours left in the current month can still be scheduled. For a completed month the same figure is Historical unused: it cannot be scheduled and is a current calculation, not a stored month-end snapshot." });
  return out;
}

export function summarise(checks: readonly Check[]): { agreeing: number; differing: number; unavailable: number } {
  const c = checks.filter((x) => x.kind === "agree");
  return { agreeing: c.filter((x) => x.status === "agrees").length, differing: c.filter((x) => x.status === "differs").length, unavailable: c.filter((x) => x.status === "unavailable").length };
}
