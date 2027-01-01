// 0186: whether the swap route is on in this environment.
import { useQuery } from "@tanstack/react-query";
import { useOrganization } from "@/providers/organization-provider";
import { useAwsApi } from "./aws-workspace";

/** The swap route sits behind its own switch. With nothing to swap the server answers "bad request" where the switch is on and "not available" where it is off; nothing is written either way. */
export function useShiftSwapAvailable(enabled: boolean) {
  const api = useAwsApi();
  const { activeOrganizationId } = useOrganization();
  const q = useQuery({
    queryKey: ["aws-shift-swap-available", activeOrganizationId],
    queryFn: async () => {
      try { await api.post("/v1/shift-swaps", { organizationId: activeOrganizationId, moves: [] }); return true; }
      catch (e) { return (e as { status?: number } | null)?.status === 400; }
    },
    enabled: enabled && !!activeOrganizationId, staleTime: Infinity, retry: false,
  });
  return q.data === true;
}
