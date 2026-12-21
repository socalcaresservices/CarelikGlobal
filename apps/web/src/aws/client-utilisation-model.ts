// Per-client utilisation for one month, built ONLY from the existing monthly-chain rows (GET /v1/reports/monthly-chain). No new rule, no new endpoint.
// One client = the sum of that client's authorization rows (optionally one service). Same definitions as utilisation-history-model.ts:
//   Delivered = billable time. Scheduled/reserved = time held ahead. Available = hours left per authorization, never netted against another.
//   Utilisation % = Delivered / Authorised. A client with no authorised time shows "—", not 0%.
// Location is deliberately NOT a column: shifts carry no office, and the attribution rule is awaiting the owner's decision (tracker C5.x).
import type { ChainRow } from "./monthly-chain-report";

export interface ClientUtilRow { clientId: string; clientCode: string; clientName: string | null; duplicateName: boolean; services: string; authorized: number; delivered: number; reserved: number; available: number; utilisation: number | null }
export type Band = "all" | "lt60" | "lt75" | "lt85" | "gt90";
export const BANDS: ReadonlyArray<{ key: Band; label: string }> = [
  { key: "all", label: "All clients" }, { key: "lt60", label: "Below 60%" }, { key: "lt75", label: "Below 75%" }, { key: "lt85", label: "Below 85%" }, { key: "gt90", label: "Above 90%" },
];
const n = (v: number | null | undefined) => Number(v ?? 0);

export function clientRows(rows: readonly ChainRow[], serviceId: string): ClientUtilRow[] {
  const by = new Map<string, { r: ClientUtilRow; names: Set<string> }>();
  for (const r of rows) {
    if (serviceId !== "all" && r.serviceId !== serviceId) continue;
    const hasHours = r.hoursLeftMinutes !== undefined && r.hoursLeftMinutes !== null;
    const e = by.get(r.clientId) ?? { r: { clientId: r.clientId, clientCode: r.clientCode, clientName: r.clientName ?? null, duplicateName: !!r.duplicateName, services: "", authorized: 0, delivered: 0, reserved: 0, available: 0, utilisation: null }, names: new Set<string>() };
    e.r.authorized += n(r.authorizedMinutes);
    e.r.delivered += n(r.billableMinutes);
    e.r.reserved += n(r.reservedMinutes);
    e.r.available += Math.max(n(hasHours ? r.hoursLeftMinutes : r.remainingMinutes), 0);
    e.names.add(r.serviceName);
    by.set(r.clientId, e);
  }
  return [...by.values()].map(({ r, names }) => ({ ...r, services: [...names].sort().join(", "), utilisation: r.authorized > 0 ? r.delivered / r.authorized : null }));
}
export function inBand(u: number | null, b: Band): boolean {
  if (b === "all") return true;
  if (u === null) return false;
  return b === "lt60" ? u < 0.6 : b === "lt75" ? u < 0.75 : b === "lt85" ? u < 0.85 : u > 0.9;
}
