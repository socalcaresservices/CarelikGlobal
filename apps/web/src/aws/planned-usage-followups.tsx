// Dashboard > Utilisation: follow-up opportunities from the planned-usage rules (GET /v1/utilisation, the same source and query key as the Planned usage page). Advisory only: it lists
// clients to review; it never schedules, messages anyone or changes an authorisation. A client with no planned target is counted but never called behind. Hidden where the feature is off.
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Card } from "@carelik/ui";
import { formatDuration } from "@/lib/service-verification";
import { useOrganization } from "@/providers/organization-provider";
import { useAwsApi } from "./aws-workspace";
import { useServiceDeliveryAvailable } from "./home-labels-data";
import { clientLabel } from "./name-label";
import { percentText, reasonWord, statusWord, type UtilRow, type UtilSettings } from "./planned-usage-model";
import { InfoTip } from "./ui/info-tip";

const FOLLOW_UP = new Set(["at_risk", "behind_pace", "over_authorization", "projected_over"]);

export function PlannedUsageFollowUps({ current }: { current: string }) {
  const api = useAwsApi();
  const { activeOrganizationId: org, hasPermission } = useOrganization();
  const canRead = hasPermission("visits.read");
  const { available } = useServiceDeliveryAvailable(!!org && canRead);
  const q = useQuery({
    queryKey: ["planned-usage", org, current],
    queryFn: () => api.get<{ settings: UtilSettings | null; rows: UtilRow[] }>("/v1/utilisation", { organizationId: org, monthStart: `${current}-01` }),
    enabled: !!org && canRead && available,
    retry: false,
  });
  if (!canRead || !available) return null;
  if (q.isError) return <Card className="p-3" data-testid="planned-followups"><p role="alert" className="text-sm text-red-700">Planned-usage follow-ups could not be loaded. Nothing was changed.</p></Card>;
  if (!q.data) return <Card className="p-3" data-testid="planned-followups"><p role="status" className="text-sm text-og-sub">Loading planned-usage follow-ups…</p></Card>;
  const rows = q.data.rows;
  const follow = rows.filter((r) => FOLLOW_UP.has(r.status));
  const noTarget = rows.filter((r) => r.status === "no_planned_target").length;
  return (
    <Card className="p-3" data-testid="planned-followups">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex items-center gap-1.5"><h2 className="text-base font-semibold text-og-ink">Planned-usage follow-ups</h2><InfoTip label="About Planned-usage follow-ups">Clients to follow up against their planned usage.</InfoTip></div>
        <Link className="inline-flex min-h-11 items-center text-sm text-og-link underline md:min-h-6" to="/planned-usage">Open Planned usage</Link>
      </div>
      <p className="text-sm text-og-sub">{follow.length === 0 ? "No clients need a follow-up against their planned usage." : `${follow.length} client service${follow.length === 1 ? "" : "s"} to review.`}{noTarget > 0 ? ` ${noTarget} ${noTarget === 1 ? "has" : "have"} no planned target yet, so ${noTarget === 1 ? "it is" : "they are"} not judged against one.` : ""}</p>
      {follow.length > 0 ? (
        <ul className="mt-2 divide-y divide-og-line text-sm">
          {follow.slice(0, 8).map((r) => (
            <li key={`${r.clientId}-${r.serviceId}-${r.authorizationLineageId ?? ""}`} className="flex flex-wrap items-baseline justify-between gap-2 py-1.5" data-testid="planned-followup-row">
              <span><span className="font-medium">{clientLabel(r) ?? "—"}</span> · {r.serviceName}</span>
              <span className="text-og-sub">{statusWord(r.status)} · projected {percentText(r.projectedUtilisationPercent)} · {formatDuration(r.hoursLeftMinutes)} authorised left{r.attentionReasons.length > 0 ? ` · ${r.attentionReasons.map(reasonWord).join("; ")}` : ""}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {follow.length > 8 ? <p className="mt-1 text-xs text-og-sub">Showing 8 of {follow.length}. The full list is on the Planned usage page.</p> : null}
    </Card>
  );
}
