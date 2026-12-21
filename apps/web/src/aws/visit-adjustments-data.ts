// C2.6 (data side): corrected-visit lookup used by the schedule. See visit-adjustments.tsx for the chip that shows it.
import { createContext, useContext } from "react";
import { useQuery } from "@tanstack/react-query";
import { useOrganization } from "@/providers/organization-provider";
import { useAwsApi } from "./aws-workspace";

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
