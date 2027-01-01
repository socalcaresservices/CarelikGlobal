// ONE scope for every Utilisation figure (directive 2026-12-21): a date range plus county, client primary office, service, client status and programme.
// KPI cards, the client table, exports and the reconciliation checks all start from the SAME filtered rows (applyScope), so they cannot disagree.
// Range: whole calendar months only. Each month's figures come from the existing monthly report and are added together; nothing is prorated. Partial-month ranges are NOT offered (see docs/ux/DESIGN-date-ranges-and-office-attribution.md).
// Payer (shown as "Payer"; the field is authorizations.payer, free text, not a controlled programme or funding-source list). Internal key stays `programme`.
// Office: the CLIENT PRIMARY office only (one per client, so nothing is counted twice). Responsible service/shift office is not recorded, so it is not a filter and not guessed.
import type { ChainRow } from "./monthly-chain-report";
import { monthWords } from "./recurring-format";
import { countyMatches } from "./offices-data";
import { monthList } from "./utilisation-history-model";

export type RangeKey = "this" | "last" | "3" | "6" | "12" | "custom";
export interface Scope { range: RangeKey; from: string; to: string; county: string; office: string; service: string; status: string; programme: string }
export const UNASSIGNED = "__unassigned__";
/** More than one payer on the client's authorizations for that service and month. Never folded into one payer. */
export const MULTIPLE = "__multiple__";
export const DEFAULT_SCOPE: Scope = { range: "this", from: "", to: "", county: "", office: "", service: "all", status: "all", programme: "" };
export const RANGES: ReadonlyArray<{ key: RangeKey; label: string }> = [
  { key: "this", label: "This month" }, { key: "last", label: "Last month" }, { key: "3", label: "Last 3 months" }, { key: "6", label: "Last 6 months" }, { key: "12", label: "Last 12 months" }, { key: "custom", label: "Custom range" },
];
export const MAX_MONTHS = 24;
const isMonth = (m: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(m);

/** The calendar months a range covers, oldest first. "Last N months" are the N COMPLETED months before the current one; "This month" is month to date. A custom range is from..to inclusive (swapped if reversed, capped at 24). Invalid custom input yields no months. */
export function rangeMonths(s: Pick<Scope, "range" | "from" | "to">, current: string): string[] {
  switch (s.range) {
    case "this": return [current];
    case "last": return monthList(current, 1).slice(0, 1);
    case "3": case "6": case "12": return monthList(current, Number(s.range)).slice(0, Number(s.range));
    case "custom": {
      if (!isMonth(s.from) || !isMonth(s.to)) return [];
      const [a, b] = s.from <= s.to ? [s.from, s.to] : [s.to, s.from];
      const out: string[] = [];
      let [y, m] = a.split("-").map(Number) as [number, number];
      while (`${y}-${String(m).padStart(2, "0")}` <= b && out.length < MAX_MONTHS) { out.push(`${y}-${String(m).padStart(2, "0")}`); m += 1; if (m > 12) { m = 1; y += 1; } }
      return out;
    }
  }
}

export interface TaggedRow extends ChainRow { month: string }
export interface ScopeContext {
  clientCounty: ReadonlyMap<string, string>;
  clientPrimaryOffice: ReadonlyMap<string, string>;
  clientStatus: ReadonlyMap<string, string>;
  /** `${month}|${clientId}|${serviceId}` → the authorization PAYER (free text entered on the authorization), or MULTIPLE when authorizations carry different payers. null when payer data is not available in this environment. */
  program: ReadonlyMap<string, string> | null;
}
export const programKey = (month: string, clientId: string, serviceId: string) => `${month}|${clientId}|${serviceId}`;

export function applyScope(rows: readonly TaggedRow[], s: Scope, ctx: ScopeContext): TaggedRow[] {
  return rows.filter((r) =>
    (s.service === "all" || r.serviceId === s.service) &&
    countyMatches(s.county, ctx.clientCounty.get(r.clientId)) &&
    (!s.office || (s.office === "none" ? !ctx.clientPrimaryOffice.has(r.clientId) : ctx.clientPrimaryOffice.get(r.clientId) === s.office)) &&
    (s.status === "all" || ctx.clientStatus.get(r.clientId) === s.status) &&
    (!s.programme || (!!ctx.program && (s.programme === UNASSIGNED ? !ctx.program.has(programKey(r.month, r.clientId, r.serviceId)) : ctx.program.get(programKey(r.month, r.clientId, r.serviceId)) === s.programme))));
}

/** One line saying exactly what a figure covers. Shown on every card and table so a filtered view can never be mistaken for the whole agency. */
export function scopeText(s: Scope, months: readonly string[], names: { office?: string | undefined; service?: string | undefined }): string {
  const range = months.length === 0 ? "No months selected" : months.length === 1 ? monthWords(months[0]!) : `${monthWords(months[0]!)} to ${monthWords(months[months.length - 1]!)} (${months.length} months)`;
  const parts = [range, s.county ? (s.county === "none" ? "No county set" : `${s.county} County`) : "All counties", s.office ? (s.office === "none" ? "Client primary office: Unassigned" : `Client primary office: ${names.office ?? "selected"}`) : "All offices",
    s.service === "all" ? "All services" : names.service ?? "One service", s.status === "all" ? "All client statuses" : `${s.status[0]!.toUpperCase()}${s.status.slice(1)} clients`,
    s.programme ? (s.programme === UNASSIGNED ? "Payer: Not recorded" : s.programme === MULTIPLE ? "Payer: Multiple payers" : `Payer: ${s.programme}`) : "All payers"];
  return parts.join(" · ");
}

export function scopeFromParams(p: URLSearchParams): Scope {
  const range = (RANGES.find((r) => r.key === p.get("range"))?.key ?? "this") as RangeKey;
  return { range, from: p.get("from") ?? "", to: p.get("to") ?? "", county: p.get("county") ?? "", office: p.get("primaryOffice") ?? "", service: p.get("service") ?? "all", status: p.get("status") ?? "all", programme: p.get("payer") ?? "" };
}
// The address names. `office` is stored as ?primaryOffice= because the Dashboard's own Location filter already uses ?office=.
const PARAM: Record<keyof Scope, string> = { range: "range", from: "from", to: "to", county: "county", office: "primaryOffice", service: "service", status: "status", programme: "payer" };
export function scopeToParams(base: URLSearchParams, s: Scope): URLSearchParams {
  const next = new URLSearchParams(base);
  for (const k of Object.keys(PARAM) as Array<keyof Scope>) next.delete(PARAM[k]);
  for (const k of Object.keys(PARAM) as Array<keyof Scope>) { const v = s[k]; if (v && v !== DEFAULT_SCOPE[k]) next.set(PARAM[k], v); }
  return next;
}
