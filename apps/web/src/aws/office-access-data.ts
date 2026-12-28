// What the signed-in person may do with offices (0171). Null where the route or the migration is missing.
import { useQuery } from "@tanstack/react-query";
import { useContext, useSyncExternalStore } from "react";
import { selectedOffice, subscribeOffice } from "@/lib/office-selection";
import { useOrganization } from "@/providers/organization-provider";
import { AwsApiContext } from "./aws-workspace";

export interface OfficeAccess {
  enforced: boolean; canManage: boolean; canSwitch: boolean; limited: boolean;
  offices: Array<{ officeId: string; name: string; canEdit: boolean }>;
  grantable: Array<{ officeId: string; name: string; canEdit: boolean }>;
  people: Array<{ userId: string; name: string; role: string; isSelf: boolean; grants: Array<{ officeId: string; level: "view" | "edit" }> }>;
}
export function useOfficeAccess() {
  const api = useContext(AwsApiContext);
  const { activeOrganizationId } = useOrganization();
  const q = useQuery({
    queryKey: ["office-access", activeOrganizationId],
    queryFn: async () => (await api!.get<{ access?: OfficeAccess | null }>("/v1/office-access", { organizationId: activeOrganizationId })).access ?? null,
    enabled: !!api && !!activeOrganizationId,
    retry: false,
    staleTime: 30_000,
  });
  return q.data ?? null;
}

/** True where office access exists: the header box is then the ONLY office control, and pages show none of their own. */
export const useHeaderOfficeOnly = () => useOfficeAccess() !== null;

/** The office chosen in the header box, or "" for All offices. */
export function useHeaderOffice() {
  const { activeOrganizationId } = useOrganization();
  return useSyncExternalStore(subscribeOffice, () => selectedOffice(activeOrganizationId));
}
