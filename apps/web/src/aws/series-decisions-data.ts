import { useQuery } from "@tanstack/react-query";
import { useOrganization } from "@/providers/organization-provider";
import { useAwsApi } from "./aws-workspace";

export interface DecisionDate { seriesId: string; localDate: string; reason: string; minutes: number; startsAt: string; endsAt: string; clientCode: string; caregiverCode: string | null; decision: string | null; decisionReason: string | null }
export function useSeriesDecisions(enabled: boolean) {
  const api = useAwsApi();
  const { activeOrganizationId } = useOrganization();
  return useQuery({
    queryKey: ["series-decisions", activeOrganizationId], enabled: enabled && !!activeOrganizationId, retry: false, staleTime: 30_000,
    queryFn: async () => {
      const r = await api.get<{ dates: DecisionDate[] }>("/v1/shift-series/decisions", { organizationId: activeOrganizationId });
      if (!r || !Array.isArray(r.dates)) throw new Error("not available");   // anything but a real answer means "not turned on"
      return r.dates;
    },
  });
}

