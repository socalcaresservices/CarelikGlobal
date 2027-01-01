// G11: the office on a schedule or report row, only where there is more than one to tell apart. It names the client's primary office from the
// reads the server already narrows to what this person may see, so it adds no access.
import { useContext } from "react";
import { useQuery } from "@tanstack/react-query";
import { useOrganization } from "@/providers/organization-provider";
import { AwsApiContext } from "./aws-workspace";
import { severalOffices, useOffices, type PeopleFacets } from "./offices-data";

/** The client's office name, or null (one office, no office, or not visible to this person). Rows may know the client by id or by code. */
function useRecordOfficeName(client: { clientId?: string | null | undefined; code?: string | null | undefined }): string | null {
  const api = useContext(AwsApiContext);
  const { activeOrganizationId, hasPermission } = useOrganization();
  const staff = hasPermission("clients.names.read") || hasPermission("visits.manage");
  const { offices } = useOffices(staff);
  const several = severalOffices(offices);
  const facets = useQuery({
    queryKey: ["people-facets", activeOrganizationId],
    queryFn: async () => (await api!.get<{ facets: PeopleFacets }>("/v1/people-facets", { organizationId: activeOrganizationId })).facets,
    enabled: several && !!api && !!activeOrganizationId,
    retry: false,
    staleTime: 30_000,
  });
  if (!several) return null;
  const mine = (facets.data?.clientOffices ?? []).filter((r) => (client.clientId ? r.clientId === client.clientId : !!client.code && r.clientCode === client.code));
  const primary = mine.find((r) => r.isPrimary) ?? mine[0];
  return offices.find((o) => o.officeId === primary?.officeId)?.name ?? null;
}

export function RecordOffice(client: { clientId?: string | null | undefined; code?: string | null | undefined }) {
  const name = useRecordOfficeName(client);
  return name ? <span data-testid="record-office" className="block text-xs font-normal text-slate-600">{name}</span> : null;
}
