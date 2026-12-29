// Same-day time-change notes (0146) on the visit review page: why the visit ran at a different time than scheduled. Read-only; the note changes neither the schedule nor the visit times and approves nothing.
import { useQuery } from "@tanstack/react-query";
import { Card } from "@carelik/ui";
import { useOrganization } from "@/providers/organization-provider";
import { useAwsApi } from "./aws-workspace";
import { useServiceDeliveryAvailable } from "./home-labels-data";

interface Note { id: string; recordedAt: string; clientRequested: boolean; verbal: boolean; reason: string }

export function TimeChangeNotesCard({ visitId }: { visitId: string }) {
  const api = useAwsApi();
  const { activeOrganizationId: org } = useOrganization();
  const { available } = useServiceDeliveryAvailable(!!org);
  const q = useQuery({
    queryKey: ["visit-time-changes", org, visitId],
    queryFn: async () => (await api.get<{ notes: Note[] }>(`/v1/visits/${encodeURIComponent(visitId)}/time-changes`, { organizationId: org })).notes,
    enabled: !!org && available, retry: false,
  });
  if (!available || q.isLoading) return null;
  if (q.isError) return <p role="alert" className="text-sm text-red-700">The time-change notes could not be loaded.</p>;
  if (!q.data || q.data.length === 0) return null;
  return (
    <Card className="p-3" data-testid="time-change-notes">
      <h2 className="text-base font-semibold text-og-ink">Why the times changed</h2>
      <ul className="mt-1 space-y-1 text-sm text-og-ink">
        {q.data.map((n) => (
          <li key={n.id}>{n.reason} <span className="text-og-sub">· {new Date(n.recordedAt).toLocaleString("en-US", { month: "2-digit", day: "2-digit", year: "numeric", hour: "numeric", minute: "2-digit" })}{n.clientRequested ? " · client asked" : ""}{n.verbal ? " · verbal" : ""}</span></li>
        ))}
      </ul>
    </Card>
  );
}
