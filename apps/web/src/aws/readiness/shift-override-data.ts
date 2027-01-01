import { useQuery } from "@tanstack/react-query";
import { useOrganization } from "@/providers/organization-provider";
import { useAwsApi } from "../aws-workspace";

export interface OverrideTarget {
  action: "create" | "assign" | "reschedule"; caregiverRecordId: string;
  shiftId?: string | undefined; clientId?: string | undefined; serviceId?: string | undefined; date?: string | undefined; startTime?: string | undefined; endTime?: string | undefined;
}
/** What the surrounding form adds to the save. */
export interface OverrideSave { /** Shown in the box only; never sent. */ clientName?: string | undefined; changeReason?: string; confirmLongShift?: boolean; disabled?: boolean; /** Shows "Choose another caregiver" where the form has a caregiver field. */ onChooseAnother?: () => void; onSaved: (saved: { reservedMinutes: number | null; remainingMinutes: number | string | null }) => void | Promise<void> }
interface Block { check: string; code: string; message: string; allowed: boolean; inForce: boolean }
export interface OverridePreview { blocks: Block[]; date: string; startTime: string; endTime: string; caregiverName: string; clientCode: string | null; serviceName: string | null; endsEarlierApproval: boolean }

export function useShiftOverrideAvailable(): boolean {
  const api = useAwsApi();
  const { activeOrganizationId, hasPermission } = useOrganization();
  const q = useQuery({
    queryKey: ["shift-override-available", activeOrganizationId],
    queryFn: async () => (await api.get<{ available: boolean }>("/v1/shift-override", { organizationId: activeOrganizationId })).available === true,
    enabled: !!activeOrganizationId && hasPermission("overrides.manage"), retry: false, staleTime: 60_000,
  });
  return hasPermission("overrides.manage") && q.data === true;
}

export function useShiftOverridePreview(target: OverrideTarget | null) {
  const api = useAwsApi();
  const { activeOrganizationId } = useOrganization();
  const available = useShiftOverrideAvailable();
  const q = useQuery({
    queryKey: ["shift-override", activeOrganizationId, target],
    queryFn: async () => (await api.post<{ preview: OverridePreview }>("/v1/shift-override/preview", { organizationId: activeOrganizationId, ...target })).preview,
    enabled: available && !!target, retry: false,
  });
  const pending = q.data?.blocks.filter((b) => !b.inForce) ?? [];
  return { available, preview: available && target && pending.length > 0 ? q.data! : null, error: available && target && q.isError ? q.error : null };
}
