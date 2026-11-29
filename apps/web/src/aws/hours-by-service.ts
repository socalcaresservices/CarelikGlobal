import type { ChainRow } from "./monthly-chain-report";

/** One data set for the Reports hours view: the chart and the table both read this, so they can never disagree. */
export function hoursByService(rows: ChainRow[], hasHours: boolean) {
  const m = new Map<string, { serviceId: string; serviceName: string; authorized: number; worked: number; billable: number; left: number; authorizations: number }>();
  for (const r of rows) {
    const e = m.get(r.serviceId) ?? { serviceId: r.serviceId, serviceName: r.serviceName, authorized: 0, worked: 0, billable: 0, left: 0, authorizations: 0 };
    e.authorized += Number(r.authorizedMinutes ?? 0); e.worked += Number(r.workedMinutes ?? 0);
    e.billable += Number((hasHours ? r.hoursBillableMinutes : r.billableMinutes) ?? 0);
    e.left += Math.max(Number(r.hoursLeftMinutes ?? r.remainingMinutes ?? 0), 0);   // Hours left adds only authorizations that still have time (never netted against an overage)
    e.authorizations += 1; m.set(r.serviceId, e);
  }
  return [...m.values()].sort((a, b) => a.serviceName.localeCompare(b.serviceName));
}
