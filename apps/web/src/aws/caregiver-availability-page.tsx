import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@carelik/ui";
import type { AwsApiClient } from "@/lib/aws-api";
import { useOrganization } from "@/providers/organization-provider";
import { formatClockTime, formatDateTime } from "@/lib/service-verification";
import { MyAvailability } from "./readiness/availability-section";
import { InfoTip } from "./ui/info-tip";
import { useCgT } from "./cg-shell-i18n";


const OFFER_KEY: Record<string, "cg.offer.available" | "cg.offer.not_available" | "cg.offer.assigned" | "cg.offer.filled" | "cg.offer.cancelled"> = { available: "cg.offer.available", not_available: "cg.offer.not_available", assigned: "cg.offer.assigned", filled: "cg.offer.filled", cancelled: "cg.offer.cancelled" };
type Opportunity = { offerId: string; status: string; serviceCode: string; serviceName: string; startsAt: string; endsAt: string; clientLabel: string };
const when = (value: string) => formatDateTime(value);

export function CaregiverAvailabilityPage({ api }: { api: AwsApiClient }) {
  const { t } = useCgT();
  const { activeOrganizationId } = useOrganization();
  const qc = useQueryClient();
  const opportunities = useQuery({
    queryKey: ["my-care-opportunities", activeOrganizationId],
    queryFn: () => api.get<{ opportunities: Opportunity[] }>("/v1/care-opportunities", { organizationId: activeOrganizationId }),
    enabled: !!activeOrganizationId,
    refetchInterval: 15_000,
  });
  const respond = useMutation({
    mutationFn: ({ offerId, available }: { offerId: string; available: boolean }) => api.post("/v1/care-opportunities/" + offerId + "/respond", { organizationId: activeOrganizationId, available }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["my-care-opportunities", activeOrganizationId] }),
  });

  const offers = opportunities.data?.opportunities ?? [];
  return <section className="max-w-3xl space-y-3">
    {respond.isError ? <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{t("cg.offer.saveFailed")}</p> : null}
    <div className="flex items-center gap-1.5">
      <h1 className="text-xl font-bold tracking-tight text-slate-950">{t("cg.shell.avail.title")}</h1>
      <InfoTip label={t("cg.shell.avail.about")}>{t("cg.shell.avail.aboutText")}</InfoTip>
    </div>
    <MyAvailability />
    <section aria-labelledby="care-opps-heading" className="space-y-2">
      <h2 id="care-opps-heading" className="text-sm font-semibold text-slate-950">{t("cg.shell.avail.opportunities")}</h2>
      {!opportunities.isLoading && offers.length === 0 ? <p className="text-sm text-slate-500">{t("cg.shell.avail.noOpportunities")}</p> : null}
      <ul className="space-y-1.5">
        {offers.map((o) => (
          <li key={o.offerId} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-lg border border-slate-200 bg-og-card p-2">
            <div className="min-w-0">
              <p className="font-medium text-slate-900">{o.serviceName} · {o.clientLabel}</p>
              <p className="text-sm text-slate-600">{when(o.startsAt)}–{formatClockTime(o.endsAt)}{o.status === "sent" ? "" : <span> · {t(OFFER_KEY[o.status] ?? "cg.offer.updated")}</span>}</p>
            </div>
            {o.status === "sent" ? (
              <div className="flex items-center gap-3">
                <Button className="min-h-11" loading={respond.isPending} onClick={() => respond.mutate({ offerId: o.offerId, available: true })}>{t("cg.shell.avail.available")}</Button>
                <button type="button" className="inline-flex min-h-11 items-center px-1 text-sm font-medium text-og-link underline underline-offset-2 disabled:text-slate-500 disabled:no-underline" disabled={respond.isPending} onClick={() => respond.mutate({ offerId: o.offerId, available: false })}>{t("cg.shell.avail.notAvailableBtn")}</button>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  </section>;
}
