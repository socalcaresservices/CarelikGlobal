// The caregiver's hours on the Verify Visit screens: Authorized, Used, Available for this client, service and month, from the server's one calculation (0178),
// and a time to end by when it is close. The daily and weekly limits behind it are never shown.
import { useQuery } from "@tanstack/react-query";
import type { ServiceVerificationBackend, VisitHours, VisitHoursFor } from "@/lib/sv-backend";
import { useI18n } from "@/i18n/core";

/** 1800 -> "30", 690 -> "11.5", 1430 -> "23.83". */
export const hoursNumber = (minutes: number) => String(Math.round((Math.max(minutes, 0) / 60) * 100) / 100);

export function useVisitHours(backend: ServiceVerificationBackend, organizationId: string | null | undefined, of: VisitHoursFor | null, refreshMs?: number, /** before / during / after: each step asks again, never reusing the step before it. */ step = "") {
  const q = useQuery({
    queryKey: ["caregiver-visit-hours", organizationId, step, of],
    queryFn: () => backend.getVisitHours!(organizationId!, of!),
    enabled: !!backend.getVisitHours && !!organizationId && !!of,
    refetchInterval: refreshMs ?? false,
    retry: false,
    staleTime: 0,
  });
  return q.data ?? null;   // null on a server without the calculation: the screen keeps what it showed before
}

export function VisitHoursPanel({ hours }: { hours: VisitHours }) {
  const { t } = useI18n();
  const none = hours.availableMinutes <= 0;
  const month = new Date(`${hours.month}-01T00:00:00Z`).toLocaleDateString(undefined, { month: "long", year: "numeric", timeZone: "UTC" });
  const tile = (value: number, label: string, strong = false) => (
    <div className="flex flex-col">
      <b className={`text-[26px] leading-[34px] tabular-nums ${strong ? `font-extrabold ${none ? "text-[#8C1D18]" : "text-[#0B5E5B]"}` : "font-bold"}`}>{hoursNumber(value)}</b>
      <span className={`text-sm leading-5 ${strong ? `font-bold ${none ? "text-[#8C1D18]" : "text-[#0B5E5B]"}` : "text-[#3F5660]"}`}>{label}</span>
    </div>
  );
  return (
    <section data-testid="visit-hours" aria-label={t("cg.visit.hours.panel", { month })} className="rounded-2xl bg-[#E8F5F3] px-2 py-3.5 text-center text-[#0F2430]">
      <p className="mb-1 text-[13px] font-semibold text-[#3F5660]">{hours.serviceName}{hours.serviceCode ? ` · ${hours.serviceCode}` : ""} · {month}</p>
      <div className="grid grid-cols-3">
        {tile(hours.authorizedMinutes, t("cg.visit.hours.authorized"))}
        {tile(hours.usedMinutes, t("cg.visit.hours.used"))}
        {tile(hours.availableMinutes, t("cg.visit.hours.available"), true)}
      </div>
    </section>
  );
}

export function EndByReminder({ hours }: { hours: VisitHours }) {
  const { t } = useI18n();
  if (!hours.remind || !hours.endBy) return null;
  const time = new Date(hours.endBy).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return <p role="status" data-testid="visit-end-by" className="rounded-[14px] bg-[#FFF0D2] px-4 py-4 text-center text-lg font-bold text-[#7A3B05]">{t("cg.visit.hours.endBy", { time })}</p>;
}
