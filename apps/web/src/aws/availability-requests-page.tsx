// Pending availability requests (0130). The destination of the dashboard's Availability requests row and of the notification sent to each reviewer: the list, with the exact request
// from the notification opened and highlighted. A request that is no longer pending says what happened to it instead of disappearing.
import { useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { Card } from "@carelik/ui";
import { formatDateTime } from "@/lib/service-verification";
import { useOrganization } from "@/providers/organization-provider";
import { useAvailabilityAttention, useAwsApi } from "./aws-workspace";
import { AvailabilityReview } from "./readiness/availability-review";
import { REQUEST_STATUS_LABEL } from "./readiness/format";
import { InfoTip } from "./ui/info-tip";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
interface AnyRow { requestId: string; caregiverCode: string; caregiverName: string; status: string; reviewedAt: string | null; reviewNote: string | null }

export function AvailabilityRequestsPage() {
  const api = useAwsApi();
  const { activeOrganizationId, hasPermission } = useOrganization();
  const [params] = useSearchParams();
  const raw = params.get("request");
  const focus = raw && UUID.test(raw) ? raw.toLowerCase() : null;
  const canRead = hasPermission("availability.read");
  const att = useAvailabilityAttention();
  const pending = useQuery({
    queryKey: ["availability-requests", activeOrganizationId], enabled: canRead && !!activeOrganizationId,
    queryFn: async () => (await api.get<{ requests: AnyRow[] }>("/v1/availability/requests", { organizationId: activeOrganizationId, status: "pending" })).requests,
  });
  const stillPending = !!focus && (pending.data ?? []).some((r) => r.requestId === focus);
  const all = useQuery({
    queryKey: ["availability-requests-all", activeOrganizationId], enabled: canRead && !!activeOrganizationId && !!focus && pending.isSuccess && !stillPending,
    queryFn: async () => (await api.get<{ requests: AnyRow[] }>("/v1/availability/requests", { organizationId: activeOrganizationId, status: "all" })).requests,
  });
  if (!canRead) return <p className="text-sm text-slate-600">You do not have access to availability requests.</p>;
  const decided = focus && !stillPending ? (all.data ?? []).find((r) => r.requestId === focus) : null;
  return (
    <div className="max-w-5xl space-y-3">
      <p><Link to="/care-team" className="text-sm underline">← Care Team</Link></p>
      <div className="flex items-center gap-1.5"><h1 className="text-xl font-bold tracking-tight text-og-ink">Availability requests{att.data ? <span className="font-og-mono tabular-nums" data-testid="pending-count"> · {att.data.pending} pending</span> : null}</h1><InfoTip label="About this section">Caregivers&apos; requests to change their available hours.</InfoTip></div>
      {focus && pending.isSuccess && !stillPending ? (
        decided ? (
          <Card><p role="status" className="text-sm text-slate-900" data-testid="request-resolved">
            The request from {decided.caregiverName} ({decided.caregiverCode}) is already <strong>{(REQUEST_STATUS_LABEL[decided.status] ?? decided.status).toLowerCase()}</strong>{decided.reviewedAt ? ` (${formatDateTime(decided.reviewedAt)})` : ""}.{decided.reviewNote ? ` Note: ${decided.reviewNote}` : ""} Nothing more is needed.
          </p></Card>
        ) : all.isLoading ? <p role="status" className="text-sm text-slate-600">Looking for that request…</p>
          : <Card><p role="status" className="text-sm text-slate-900" data-testid="request-resolved">That request is not in your agency, or is no longer available.</p></Card>
      ) : null}
      <AvailabilityReview focusRequestId={focus} />
    </div>
  );
}
