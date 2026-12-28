// What the signed-in person may do with offices (0171). Null where the route or the migration is missing.
import { useQuery } from "@tanstack/react-query";
import { useContext } from "react";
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
