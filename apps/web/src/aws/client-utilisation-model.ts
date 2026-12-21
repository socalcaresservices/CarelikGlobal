// Per-client utilisation for one month, built ONLY from the existing monthly-chain rows (GET /v1/reports/monthly-chain). No new rule, no new endpoint.
// Four different quantities, never interchangeable (directive 2026-12-21):
//   Worked    = time actually worked on visits (workedMinutes).
//   Verified  = verified-delivered: time with a client/representative confirmation (confirmedMinutes).
//   Billable  = billable-eligible: signed visits and accepted late confirmations (billableMinutes; 0079's Billable bucket). Not an approval.
//   Approved  = billing-approved by a person (humanApprovedMinutes). null (shown "—") when this role may not see it; never shown as 0.
// Hours left and Over limit are kept apart per authorization (0079): a negative balance is shown as Over limit, never netted against another authorization's unused time.
// Utilisation % = Verified / Authorised. A client or service with no authorised time shows "—".
// Services stay separate: a client authorised for several services keeps one row per service under the client's totals.
// Location is deliberately NOT a column: shifts carry no office, and the attribution rule is awaiting the owner's decision.
import type { ChainRow } from "./monthly-chain-report";

export interface Figures { authorized: number; worked: number; verified: number; billable: number; approved: number | null; reserved: number; left: number; over: number; utilisation: number | null }
export interface ServiceRow extends Figures { serviceId: string; serviceName: string }
export interface ClientUtilRow extends Figures { clientId: string; clientCode: string; clientName: string | null; duplicateName: boolean; services: ServiceRow[]; serviceNames: string }
export type Band = "all" | "lt60" | "lt75" | "lt85" | "gt90";
export const BANDS: ReadonlyArray<{ key: Band; label: string }> = [
  { key: "all", label: "All clients" }, { key: "lt60", label: "Below 60%" }, { key: "lt75", label: "Below 75%" }, { key: "lt85", label: "Below 85%" }, { key: "gt90", label: "Above 90%" },
];
const n = (v: number | null | undefined) => Number(v ?? 0);
const zero = (): Figures => ({ authorized: 0, worked: 0, verified: 0, billable: 0, approved: null, reserved: 0, left: 0, over: 0, utilisation: null });

function add(f: Figures, r: ChainRow): void {
  const hasHours = r.hoursLeftMinutes !== undefined && r.hoursLeftMinutes !== null;
  const signed = n(hasHours ? r.hoursLeftMinutes : r.remainingMinutes);
  f.authorized += n(r.authorizedMinutes);
  f.worked += n(r.workedMinutes);
  f.verified += n(r.confirmedMinutes);
  f.billable += n(r.hoursBillableMinutes ?? r.billableMinutes);
  f.reserved += n(r.hoursReservedMinutes ?? r.reservedMinutes);
  f.left += Math.max(signed, 0);
  f.over += Math.max(-signed, 0) || n(r.hoursOverLimitMinutes ?? r.overLimitMinutes);
  if (r.humanApprovedMinutes !== null && r.humanApprovedMinutes !== undefined) f.approved = (f.approved ?? 0) + r.humanApprovedMinutes;
}
const finish = (f: Figures): Figures => ({ ...f, utilisation: f.authorized > 0 ? f.verified / f.authorized : null });

export function clientRows(rows: readonly ChainRow[], serviceId: string): ClientUtilRow[] {
  const by = new Map<string, { head: Omit<ClientUtilRow, keyof Figures | "services" | "serviceNames">; total: Figures; services: Map<string, { name: string; f: Figures }> }>();
  for (const r of rows) {
    if (serviceId !== "all" && r.serviceId !== serviceId) continue;
    const e = by.get(r.clientId) ?? { head: { clientId: r.clientId, clientCode: r.clientCode, clientName: r.clientName ?? null, duplicateName: !!r.duplicateName }, total: zero(), services: new Map() };
    add(e.total, r);
    const s = e.services.get(r.serviceId) ?? { name: r.serviceName, f: zero() };
    add(s.f, r);
    e.services.set(r.serviceId, s);
    by.set(r.clientId, e);
  }
  return [...by.values()].map((e) => {
    const services = [...e.services.entries()].map(([id, s]) => ({ serviceId: id, serviceName: s.name, ...finish(s.f) })).sort((a, b) => a.serviceName.localeCompare(b.serviceName));
    return { ...e.head, ...finish(e.total), services, serviceNames: services.map((s) => s.serviceName).join(", ") };
  });
}
export function inBand(u: number | null, b: Band): boolean {
  if (b === "all") return true;
  if (u === null) return false;
  return b === "lt60" ? u < 0.6 : b === "lt75" ? u < 0.75 : b === "lt85" ? u < 0.85 : u > 0.9;
}
