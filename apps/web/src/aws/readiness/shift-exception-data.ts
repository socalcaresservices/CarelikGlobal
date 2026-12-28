import { useQuery } from "@tanstack/react-query";
import { useOrganization } from "@/providers/organization-provider";
import { useAwsApi } from "../aws-workspace";

export interface Cover { check: string; code: string; message: string }
export interface EligibleShift { shiftId: string; date: string; start: string; end: string; clientCode: string; serviceName: string; currentCaregiverName: string | null; covers: Cover[] }
export interface ShiftException {
  id: string; shiftId: string; date: string; start: string; end: string; clientCode: string | null; serviceName: string | null; covers: Cover[]; reason: string;
  approvedByName: string | null; approvedAt: string; active: boolean; endedAt: string | null; endedReason: string | null;
}

export function useShiftExceptions(caregiverRecordId: string, enabled: boolean) {
  const api = useAwsApi();
  const { activeOrganizationId } = useOrganization();
  const q = useQuery({
    queryKey: ["shift-exceptions", activeOrganizationId, caregiverRecordId],
    queryFn: async () => (await api.get<{ shiftExceptions: { eligible: EligibleShift[]; history: ShiftException[] } }>(`/v1/caregivers/${encodeURIComponent(caregiverRecordId)}/shift-exceptions`, { organizationId: activeOrganizationId })).shiftExceptions,
    enabled: !!activeOrganizationId && enabled, retry: false, staleTime: 15_000,
  });
  return { available: q.isSuccess, eligible: q.data?.eligible ?? [], history: q.data?.history ?? [] };
}
