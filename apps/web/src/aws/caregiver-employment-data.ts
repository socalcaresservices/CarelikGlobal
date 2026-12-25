// Caregiver employment status (0166): shared types, labels and the list query. The screens are in caregiver-employment.tsx.
import { useQuery } from "@tanstack/react-query";
import { useOrganization } from "@/providers/organization-provider";
import { useAwsApi } from "./aws-workspace";

export type EmploymentStatus = "active" | "inactive" | "on_leave" | "resigned" | "terminated";
export const EMPLOYMENT_LABEL: Record<EmploymentStatus, string> = { active: "Active", inactive: "Inactive", on_leave: "On leave", resigned: "Resigned", terminated: "Terminated" };
export const EMPLOYMENT_BADGE: Record<EmploymentStatus, string> = {
  active: "bg-emerald-100 text-emerald-900", inactive: "bg-slate-200 text-slate-800", on_leave: "bg-amber-100 text-amber-900", resigned: "bg-slate-200 text-slate-800", terminated: "bg-red-100 text-red-900",
};
export const EMPLOYMENT_CHOICES: readonly Exclude<EmploymentStatus, "active">[] = ["inactive", "on_leave", "resigned", "terminated"];

export interface EmploymentSummary {
  caregiverRecordId: string; employmentStatus: EmploymentStatus; lastDayWorked: string | null; separationEffectiveDate: string | null;
  pendingStatus: EmploymentStatus | null; pendingEffectiveDate: string | null;
}
/** Caregivers who are not simply working (separated, on leave, or with a change scheduled). Everyone else is Active. */
export function useEmploymentSummaries() {
  const api = useAwsApi();
  const { activeOrganizationId, hasPermission } = useOrganization();
  return useQuery({
    queryKey: ["caregiver-employment", "list", activeOrganizationId],
    queryFn: async () => {
      const r = await api.get<{ employment: EmploymentSummary[] }>("/v1/caregiver-employment", { organizationId: activeOrganizationId });
      return new Map(r.employment.map((e) => [e.caregiverRecordId, e]));
    },
    enabled: !!activeOrganizationId && hasPermission("caregivers.manage"),
    retry: false,
  });
}

