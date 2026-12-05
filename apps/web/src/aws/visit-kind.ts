// How a visit came to be scheduled, derived from fields the server already returns (no new data):
//   Recurring  - it belongs to a repeating series (series_id)
//   On-demand  - it came from a care request (from_care_request)
//   Make-up    - it replaces missed time (makeup_for_shift_id)
//   One-time   - none of the above
// A client is "Hybrid" when the shown schedule holds a recurring visit AND at least one other kind (one-time, on-demand or make-up).
export type VisitKind = "recurring" | "on_demand" | "makeup" | "one_time";
export interface KindInput { clientId: string; seriesId?: string | null; fromCareRequest: boolean; makeupForShiftId?: string | null }

export const VISIT_KIND_LABEL: Record<VisitKind, string> = { recurring: "Recurring", on_demand: "On-demand", makeup: "Make-up", one_time: "One-time" };
export const VISIT_KIND_TONE: Record<VisitKind, string> = {
  recurring: "bg-violet-100 text-violet-900",
  on_demand: "bg-sky-100 text-sky-900",
  makeup: "bg-indigo-100 text-indigo-900",
  one_time: "bg-slate-100 text-slate-800",
};

export function visitKind(s: Pick<KindInput, "seriesId" | "fromCareRequest" | "makeupForShiftId">): VisitKind {
  if (s.makeupForShiftId) return "makeup";
  if (s.fromCareRequest) return "on_demand";
  if (s.seriesId) return "recurring";
  return "one_time";
}

/** Clients whose visits in this list mix a recurring schedule with other kinds of visit. */
export function hybridClientIds(shifts: readonly KindInput[]): Set<string> {
  const kinds = new Map<string, { recurring: boolean; other: boolean }>();
  for (const s of shifts) {
    const k = kinds.get(s.clientId) ?? { recurring: false, other: false };
    if (visitKind(s) === "recurring") k.recurring = true; else k.other = true;
    kinds.set(s.clientId, k);
  }
  return new Set([...kinds].filter(([, k]) => k.recurring && k.other).map(([id]) => id));
}
