// The ONE request behind every tier count: the whole open issue list (up to 200 rows, the server's page maximum), classified in action-queue.ts.
// The Dashboard, Scheduling and the Action needed page share this query key, so they are fetched once and can never disagree.
import { useQuery } from "@tanstack/react-query";
import { useOrganization } from "@/providers/organization-provider";
import { useAwsApi } from "./aws-workspace";
import type { IssueList } from "./action-issues";
import { tierCounts } from "./action-queue";
import { useNow } from "./home-data";

export function useQueueIssues() {
  const api = useAwsApi();
  const { activeOrganizationId, hasPermission } = useOrganization();
  const allowed = hasPermission("visits.read") || hasPermission("shifts.manage") || hasPermission("documents.read") || hasPermission("readiness.read");
  return useQuery({
    queryKey: ["action-issues", "options", activeOrganizationId],   // the key the Action needed page's filter options already use
    queryFn: async () => api.get<IssueList>("/v1/action-issues", { organizationId: activeOrganizationId, limit: "200" }),
    enabled: !!activeOrganizationId && allowed,
    refetchInterval: 5 * 60_000,
  });
}

/** Tier counts for the loaded list. `partial` is true when the server has more rows than one page returns: the figures are then "at least". */
export function useQueueTiers() {
  const q = useQueueIssues();
  const now = useNow();
  const issues = q.data?.issues ?? [];
  const counts = q.data ? tierCounts(issues, now) : null;
  const partial = !!q.data && q.data.matching > issues.length;
  return { query: q, counts, partial, total: q.data?.matching ?? issues.length };
}
