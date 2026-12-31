// C4.4: recommendations from a client page. The office picks a service and a time; the agency's existing matching rule (the same POST /v1/matching/candidates
// that the Schedule's suggested replacements use) lists who is eligible, with the reason for anyone who is not. Nothing is assigned here: a recommendation is
// never an assignment, and the server checks eligibility, overlap and the 8 h / 40 h limits again when someone is actually scheduled.
import { useMutation } from "@tanstack/react-query";
import { nameInList, sharedNames } from "./name-label";
import { useState } from "react";
import { Link } from "react-router-dom";
import { Button } from "@carelik/ui";
import { useOrganization } from "@/providers/organization-provider";
import { useServices } from "./client-admin";
import { useAwsApi } from "./aws-workspace";
import { actionError, ELIGIBILITY_LABEL, scoreLabel } from "./readiness/format";
import type { Candidate, Matches } from "./readiness/matching-panel";
import { SummarySection } from "./ui/summary-section";
import { ClientCalendarHours } from "./client-calendar-hours";
import { HelpLine } from "./ui/help-line";

const field = "mt-0.5 block w-full rounded-lg border border-slate-200 px-2.5 py-1 text-sm min-h-[44px] md:min-h-[32px]";
const hm = (min: number) => `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, "0")} min`;

export function ClientCaregiverFinder({ clientId }: { clientId: string }) {
  const api = useAwsApi();
  const { activeOrganizationId, hasPermission } = useOrganization();
  const services = useServices();
  const [serviceId, setServiceId] = useState("");
  const [date, setDate] = useState("");
  const [start, setStart] = useState("09:00");
  const [end, setEnd] = useState("13:00");
  const [formError, setFormError] = useState<string | null>(null);
  const find = useMutation({
    mutationFn: async () => {
      const startsAt = new Date(`${date}T${start}`), endsAt = new Date(`${date}T${end}`);
      return (await api.post<{ matches: Matches }>("/v1/matching/candidates", { organizationId: activeOrganizationId, serviceId, clientId, intervals: [{ startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString() }] })).matches;
    },
  });
  if (!hasPermission("matching.read")) return null;
  function run() {
    if (!serviceId) return setFormError("Choose the service.");
    if (!date) return setFormError("Choose the date.");
    if (!(new Date(`${date}T${end}`) > new Date(`${date}T${start}`))) return setFormError("The end time must be after the start time.");
    setFormError(null);
    find.mutate();
  }
  const m = find.data;
  const eligible = m?.candidates.filter((c) => c.eligibility === "eligible") ?? [];
  const others = m?.candidates.filter((c) => c.eligibility !== "eligible") ?? [];
  const shared = sharedNames(m?.candidates ?? [], (c) => c.caregiverRecordId, (c) => c.name);
  return (
    <SummarySection title="Find caregivers" helpLabel="About this search" help="Lists who could work this client's service at a chosen time. It assigns nobody." id="find-caregivers" summary="Who could work this client's service at a chosen time">
      <div className="space-y-3" data-testid="caregiver-finder">
        <div className="grid gap-2 sm:grid-cols-4">
          <label className="text-sm font-medium text-slate-800">Service
            <select className={field} value={serviceId} onChange={(e) => setServiceId(e.target.value)} data-testid="finder-service">
              <option value="">Choose…</option>
              {(services.data ?? []).map((s) => <option key={s.serviceId} value={s.serviceId}>{s.name}</option>)}
            </select>
          </label>
          <label className="text-sm font-medium text-slate-800">Date<input type="date" className={field} value={date} onChange={(e) => setDate(e.target.value)} data-testid="finder-date" /></label>
          <label className="text-sm font-medium text-slate-800">From<input type="time" className={field} value={start} onChange={(e) => setStart(e.target.value)} /></label>
          <label className="text-sm font-medium text-slate-800">To<input type="time" className={field} value={end} onChange={(e) => setEnd(e.target.value)} /></label>
        </div>
        {/* the same authorized / delivered / scheduled / available read as the Schedule and Planned usage (GET /v1/utilisation): no second calculation */}
        {date ? <ClientCalendarHours clientId={clientId} month={date.slice(0, 7)} /> : null}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" disabled={find.isPending} onClick={run}>{find.isPending ? "Looking…" : "Find caregivers"}</Button>
          <HelpLine>A suggestion is not an assignment. Nobody is scheduled from here.</HelpLine>
        </div>
        {formError ? <p role="alert" className="text-sm text-red-700">{formError}</p> : null}
        {find.isError ? <p role="alert" className="text-sm text-red-700">{actionError(find.error, "Caregivers could not be found.")}</p> : null}
        {m ? (
          <div className="space-y-2" data-testid="finder-results">
            {m.note ? <p className="text-xs text-slate-600">{m.note}</p> : null}
            {eligible.length === 0 ? <p className="text-sm text-slate-700" data-testid="finder-none">No caregiver is eligible for this service at this time.</p> : (
              <ul className="space-y-1.5">
                {eligible.map((c: Candidate) => (
                  <li key={c.caregiverRecordId} className="rounded-md border border-slate-200 px-2 py-1.5 text-sm" data-testid="finder-eligible">
                    <p className="font-semibold text-slate-900">{nameInList(c.name, c.caregiverCode, shared)}</p>
                    <p className="text-xs text-slate-700">{ELIGIBILITY_LABEL.eligible} · {scoreLabel(c.score)}{c.assignedToClient ? " · Already works with this client" : ""} · Scheduled that week: {hm(c.scheduledMinutesThatWeek)}</p>
                    {c.warnings.map((w) => <p key={w.check + w.message} className="text-xs text-amber-900">Not yet confirmed: {w.message}</p>)}
                  </li>
                ))}
              </ul>
            )}
            {others.length ? (
              <details className="rounded-md border border-slate-200 px-2 py-1.5">
                <summary className="min-h-[44px] cursor-pointer text-sm font-medium text-slate-900">Not available ({others.length})</summary>
                <ul className="mt-1 space-y-1.5">
                  {others.map((c) => (
                    <li key={c.caregiverRecordId} className="text-sm" data-testid="finder-blocked">
                      <p className="font-medium text-slate-900">{nameInList(c.name, c.caregiverCode, shared)} · {ELIGIBILITY_LABEL[c.eligibility]}</p>
                      <ul className="list-disc pl-5 text-xs text-slate-700">{c.blockedChecks.map((b) => <li key={b.check}>{b.message}</li>)}</ul>
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
            {hasPermission("shifts.manage") ? <p className="text-sm"><Link className="font-semibold underline" to={`/schedule?client=${encodeURIComponent(clientId)}`}>Open this client's schedule to assign</Link></p> : null}
          </div>
        ) : null}
      </div>
    </SummarySection>
  );
}
