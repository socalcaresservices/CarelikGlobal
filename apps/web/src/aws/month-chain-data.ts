// One shared read of the monthly-chain report for a month (the Reports page, Client utilisation and the KPI cards all use this key, so a month is fetched once).
import { useQuery } from "@tanstack/react-query";
import { useOrganization } from "@/providers/organization-provider";
import { useAwsApi } from "./aws-workspace";
import type { ChainRow } from "./monthly-chain-report";

export function useMonthChain(month: string) {
  const api = useAwsApi();
  const { activeOrganizationId, hasPermission } = useOrganization();
  const monthStart = `${month}-01`;
  return useQuery({
    queryKey: ["monthly-chain", activeOrganizationId, monthStart],
    enabled: !!activeOrganizationId && hasPermission("visits.read") && /^\d{4}-\d{2}$/.test(month),
    queryFn: async () => (await api.get<{ rows: ChainRow[] }>("/v1/reports/monthly-chain", { organizationId: activeOrganizationId, monthStart })).rows,
  });
}
