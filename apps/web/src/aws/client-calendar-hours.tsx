// Client calendar hours line (tracker C2.5): for ONE client and the month on screen, the authorized, delivered (verified), billable, scheduled/reserved and available hours from the same server read the Planned
// usage page uses (GET /v1/utilisation). Delivered and Available are NOT worked-per-visit figures and are never netted against each other; "Available" is the authorized time still remaining, not a target.
// Shown only where the feature is on and only when a client is chosen; a failed read says so instead of showing zeros.
import { useQuery } from "@tanstack/react-query";
import { formatDuration } from "@/lib/service-verification";
import { useOrganization } from "@/providers/organization-provider";
import { useAwsApi } from "./aws-workspace";
import { useServiceDeliveryAvailable } from "./home-labels-data";
import type { UtilRow } from "./planned-usage-model";

export function ClientCalendarHours({ clientId, month }: { clientId: string; month: string }) {
  const api = useAwsApi();
  const { activeOrganizationId: org, hasPermission } = useOrganization();
  const canRead = hasPermission("visits.read");
  const { available } = useServiceDeliveryAvailable(!!org && canRead && !!clientId);
  const q = useQuery({
    queryKey: ["planned-usage-client", org, clientId, month],
    queryFn: () => api.get<{ rows: UtilRow[] }>("/v1/utilisation", { organizationId: org, monthStart: `${month}-01`, clientId }),
    enabled: !!org && canRead && available && !!clientId && /^\d{4}-\d{2}$/.test(month),
    retry: false,
  });
  if (!clientId || !canRead || !available) return null;
  if (q.isError) return <p role="alert" data-testid="client-calendar-hours" className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-red-700">Authorized, delivered and available hours could not be loaded for this client.</p>;
  if (!q.data) return <p role="status" data-testid="client-calendar-hours" className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-600">Loading this client's authorized hours…</p>;
  const rows = q.data.rows;
  if (rows.length === 0) return <p data-testid="client-calendar-hours" className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-600">This client has no authorized time this month.</p>;
  return (
    <div data-testid="client-calendar-hours" className="space-y-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800">
      {rows.map((r) => (
        <p key={`${r.serviceId}-${r.authorizationLineageId ?? ""}`} data-testid="client-calendar-hours-row">
          <strong>{r.serviceName}</strong> · Authorized <strong>{formatDuration(r.authorizedMinutes)}</strong> · Delivered (verified) <strong>{formatDuration(r.verifiedDeliveredMinutes)}</strong> · Billable <strong>{formatDuration(r.billableMinutes)}</strong> · Scheduled / reserved <strong>{formatDuration(r.scheduledAheadMinutes)}</strong> · Available <strong>{formatDuration(r.hoursLeftMinutes)}</strong>
          {r.hasPlannedTarget ? <> · Planned target <strong>{formatDuration(r.plannedMinutes)}</strong></> : null}
        </p>
      ))}
    </div>
  );
}
