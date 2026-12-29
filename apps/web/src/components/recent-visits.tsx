// "Recent visits" under Verify Visit: the caregiver's OWN visits from the last 7 days, read-only, from the same server list the reports use (the server returns a caregiver
// only their own visits). It adds no tab and no new endpoint. SYNTHETIC data only in tests.
import { useQuery } from "@tanstack/react-query";
import { useI18n } from "@/i18n/core";
import type { MessageKey } from "@/i18n/en";
import { formatDuration, type ServiceVisitStatus } from "@/lib/service-verification";
import type { ServiceVerificationBackend } from "@/lib/sv-backend";
import { caregiverClientShort } from "@/lib/caregiver-client-label";

const STATUS_KEY: Record<ServiceVisitStatus, MessageKey> = {
  draft: "cg.recent.st.draft", awaiting_signature: "cg.recent.st.awaiting", signed: "cg.recent.st.signed",
  administrator_review: "cg.recent.st.review", corrected: "cg.recent.st.corrected", voided: "cg.recent.st.voided",
};
const localDate = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export function RecentVisits({ backend, organizationId, userId, clientNames }: { backend: ServiceVerificationBackend; organizationId: string; userId: string; clientNames: ReadonlyMap<string, string | null | undefined> }) {
  const { t, locale } = useI18n();
  const from = localDate(new Date(Date.now() - 7 * 86_400_000));
  const q = useQuery({
    queryKey: ["recent-visits", organizationId, userId, from],
    queryFn: () => backend.listVisits(organizationId, { clientId: null, caregiverUserId: userId, serviceId: null, dateFrom: from, dateTo: null, status: null }),
  });
  const rows = [...(q.data ?? [])].sort((a, b) => b.time_in.localeCompare(a.time_in)).slice(0, 10);
  return (
    <section aria-labelledby="recent-visits-heading" className="mt-4 rounded-xl border border-slate-200 bg-white p-3" data-testid="recent-visits">
      <h2 id="recent-visits-heading" className="text-sm font-semibold text-slate-900">{t("cg.recent.title")}</h2>
      {q.isLoading ? <p role="status" className="mt-2 text-sm text-slate-600">{t("cg.exp.loading")}</p> : null}
      {q.isError ? <p role="status" className="mt-2 text-sm text-red-700">{t("cg.recent.loadFail")}</p> : null}
      {q.data && rows.length === 0 ? <p className="mt-2 text-sm text-slate-600">{t("cg.recent.empty")}</p> : null}
      <ul className="mt-1 divide-y divide-slate-100">
        {rows.map((v) => (
          <li key={v.id} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 py-2 text-sm">
            <div className="min-w-0">
              <p className="font-medium text-slate-900">{caregiverClientShort(clientNames.get(v.client_id), v.client_code)} · {v.service_name}</p>
              <p className="text-slate-600">
                {new Date(v.time_in).toLocaleDateString(locale, { weekday: "short", month: "2-digit", day: "2-digit", year: "numeric" })}
                {v.worked_minutes != null ? ` · ${t("cg.recent.worked", { d: formatDuration(v.worked_minutes) })}` : ""}
              </p>
            </div>
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-900">{t(STATUS_KEY[v.status])}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
