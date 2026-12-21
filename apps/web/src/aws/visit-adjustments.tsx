// C2.6: the calendar tells a visit's times as RECORDED (the caregiver's clock-in and clock-out) apart from times an office CORRECTED afterwards.
// Evidence is the existing correction record only (is_corrected on the visit report, and each correction's before/after snapshot, written by the server when an authorised person corrects a visit).
// Nothing is inferred and nothing is changed here: no record is edited, and a corrected time is never shown as a clock-in or clock-out.
import { createContext, useContext, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { formatClockTime, formatNumericDate } from "@/lib/service-verification";
import { useOrganization } from "@/providers/organization-provider";
import { useAwsApi } from "./aws-workspace";
import { Drawer } from "./ui/drawer";

export interface AdjustedVisit { visitId: string }
/** Key of a shift's visit in the visit report: the client and the scheduled start the visit is linked to. */
export const adjustmentKey = (clientId: string, scheduledStartsAt: string) => `${clientId}|${new Date(scheduledStartsAt).getTime()}`;
const Ctx = createContext<ReadonlyMap<string, AdjustedVisit>>(new Map());
export const AdjustmentsProvider = Ctx.Provider;
export const useAdjustedVisit = (clientId: string, startsAt: string): AdjustedVisit | null => useContext(Ctx).get(adjustmentKey(clientId, startsAt)) ?? null;

interface VisitRow { id: string; clientId: string; scheduledStartsAt: string | null; isCorrected: boolean }
/** The corrected visits in a date range, keyed by client + scheduled start. A failed load shows no marker (the shift list itself is unaffected). */
export function useVisitAdjustments(from: string, to: string): ReadonlyMap<string, AdjustedVisit> {
  const api = useAwsApi();
  const { activeOrganizationId, hasPermission } = useOrganization();
  const q = useQuery({
    queryKey: ["aws-visit-adjustments", activeOrganizationId, from, to],
    queryFn: async () => (await api.get<{ visits: VisitRow[] }>("/v1/visits", { organizationId: activeOrganizationId, dateFrom: from, dateTo: to })).visits,
    enabled: !!activeOrganizationId && hasPermission("visits.read"),
    retry: false,
  });
  const map = new Map<string, AdjustedVisit>();
  for (const v of q.data ?? []) if (v.isCorrected && v.scheduledStartsAt) map.set(adjustmentKey(v.clientId, v.scheduledStartsAt), { visitId: v.id });
  return map;
}

interface Snapshot { timeIn: string | null; timeOut: string | null; workedMinutes: number; billableMinutes: number }
interface Correction { id: string; correctedByName: string; reason: string; beforeSnapshot: Snapshot; afterSnapshot: Snapshot; createdAt: string }
const span = (s: { timeIn: string | null; timeOut: string | null }) => (s.timeIn ? `${formatClockTime(s.timeIn)} – ${s.timeOut ? formatClockTime(s.timeOut) : "no time out"}` : "no time recorded");

/** A chip that opens the recorded-versus-corrected times of one visit (oldest correction first). */
export function AdjustedTimesChip({ visitId }: { visitId: string }) {
  const [open, setOpen] = useState(false);
  const api = useAwsApi();
  const q = useQuery({
    queryKey: ["aws-visit-corrections", visitId],
    queryFn: async () => (await api.get<{ corrections: Correction[] }>(`/v1/visits/${encodeURIComponent(visitId)}/corrections`)).corrections,
    enabled: open,
    retry: false,
  });
  const list = [...(q.data ?? [])].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return (
    <>
      <button type="button" data-testid="shift-adjusted" onClick={() => setOpen(true)} className="ml-1 inline-flex min-h-[44px] items-center whitespace-nowrap rounded-full bg-amber-50 px-2 text-xs font-semibold text-amber-900 underline md:min-h-6">Times corrected by office</button>
      <Drawer open={open} title="Visit times: recorded and corrected" onClose={() => setOpen(false)}>
        <div data-testid="adjusted-times" className="space-y-3 text-sm">
          {q.isLoading ? <p role="status" className="text-slate-600">Loading the correction record…</p> : null}
          {q.isError ? <p role="alert" className="text-red-700">The correction record could not be loaded. Nothing was changed.</p> : null}
          {list.length > 0 ? (
            <>
              <p><strong>Recorded by the caregiver (clock-in / clock-out):</strong> <span data-testid="recorded-times">{span(list[0]!.beforeSnapshot)}</span></p>
              <ol className="space-y-2">
                {list.map((c) => (
                  <li key={c.id} className="rounded-lg border border-slate-200 p-2" data-testid="correction">
                    <p><strong>Corrected by {c.correctedByName}</strong> on {formatNumericDate(c.createdAt)}: <span>{span(c.afterSnapshot)}</span></p>
                    <p className="text-slate-700">Reason: {c.reason}</p>
                  </li>
                ))}
              </ol>
              <p className="text-xs text-slate-600">The corrected time is an office correction. It is not a clock-in or clock-out. The original record is kept.</p>
            </>
          ) : null}
        </div>
      </Drawer>
    </>
  );
}
