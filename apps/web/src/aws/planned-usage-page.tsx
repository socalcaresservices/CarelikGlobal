// Planned usage: authorised, planned, scheduled, worked, verified, billable and remaining hours for each client and service in a month, with the owner's checkpoint rules.
// ADVISORY ONLY: nothing on this page creates shifts, changes an authorisation, contacts a family or changes billing. Reads GET /v1/utilisation (permission and agency are enforced by the server);
// a planned target needs clients.manage, the thresholds need organization.update. Names are shown only where the server returns them.
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Card } from "@carelik/ui";
import { formatDuration } from "@/lib/service-verification";
import { useOrganization } from "@/providers/organization-provider";
import { useAwsApi } from "./aws-workspace";
import { clientLabel } from "./name-label";
import { defaultMonth, hoursText, minutesFromHours, percentText, reasonWord, signedDuration, statusWord, type UtilRow, type UtilSettings } from "./planned-usage-model";

const field = "block min-h-11 rounded-md border border-og-line bg-og-card px-2 text-base text-og-ink md:min-h-8 md:text-sm";
const dur = (m: number | null | undefined) => (m === null || m === undefined ? "—" : formatDuration(m));
const failText = (e: unknown) => (e instanceof Error && e.message ? e.message : "That did not save. Try again.");

function SettingsEditor({ settings, org, onSaved }: { settings: UtilSettings; org: string; onSaved: () => void }) {
  const api = useAwsApi();
  const [days, setDays] = useState(settings.checkpointDays.join(", "));
  const [risk, setRisk] = useState(String(settings.atRiskPercent));
  const [behind, setBehind] = useState(String(settings.behindPacePercent));
  const [note, setNote] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: async () => {
      const list = days.split(",").map((d) => d.trim()).filter(Boolean).map(Number);
      if (list.length < 1 || list.length > 6 || list.some((d) => !Number.isInteger(d) || d < 1 || d > 31)) throw new Error("Enter 1 to 6 checkpoint days between 1 and 31, separated by commas.");
      const r = Number(risk), b = Number(behind);
      if (!Number.isInteger(r) || r < 1 || r > 100 || !Number.isInteger(b) || b < 1 || b > 100) throw new Error("The percentages must be whole numbers from 1 to 100.");
      await api.post("/v1/utilisation/settings", { organizationId: org, checkpointDays: list, atRiskPercent: r, behindPacePercent: b });
    },
    onSuccess: () => { setNote("Saved."); onSaved(); },
    onError: (e) => setNote(failText(e)),
  });
  return (
    <form className="mt-2 flex flex-wrap items-end gap-3" aria-label="Utilisation thresholds" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
      <label className="text-xs font-semibold text-og-sub">Checkpoint days<input className={`${field} mt-1 w-40`} value={days} onChange={(e) => setDays(e.target.value)} /></label>
      <label className="text-xs font-semibold text-og-sub">At risk below (% of planned)<input className={`${field} mt-1 w-28`} inputMode="numeric" value={risk} onChange={(e) => setRisk(e.target.value)} /></label>
      <label className="text-xs font-semibold text-og-sub">Behind pace by more than (%)<input className={`${field} mt-1 w-28`} inputMode="numeric" value={behind} onChange={(e) => setBehind(e.target.value)} /></label>
      <Button type="submit" disabled={save.isPending}>Save thresholds</Button>
      {note ? <p role="status" className="text-sm text-og-sub">{note}</p> : null}
    </form>
  );
}

function PlanEditor({ row, org, onSaved }: { row: UtilRow; org: string; onSaved: () => void }) {
  const api = useAwsApi();
  const [hours, setHours] = useState(hoursText(row.plannedMinutes));
  const [pattern, setPattern] = useState(row.planPattern === "scheduled" ? "scheduled" : "even");
  const [note, setNote] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: async (clear: boolean) => {
      const minutes = clear ? null : minutesFromHours(hours);
      if (minutes === undefined) throw new Error("Enter the planned hours as a number, for example 40 or 12.5.");
      await api.post("/v1/utilisation/plans", { organizationId: org, clientId: row.clientId, serviceId: row.serviceId, plannedMinutes: minutes, pattern });
    },
    onSuccess: (_d, clear) => { setNote(clear ? "Target cleared." : "Saved."); if (clear) setHours(""); onSaved(); },
    onError: (e) => setNote(failText(e)),
  });
  return (
    <div className="flex flex-wrap items-center gap-2">
      <label className="sr-only" htmlFor={`plan-${row.clientId}-${row.serviceId}`}>Planned hours for {clientLabel(row) ?? "this client"}, {row.serviceName}</label>
      <input id={`plan-${row.clientId}-${row.serviceId}`} className={`${field} w-24`} inputMode="decimal" value={hours} placeholder="hours" onChange={(e) => setHours(e.target.value)} />
      <select className={field} aria-label="How planned hours are spread" value={pattern} onChange={(e) => setPattern(e.target.value)}>
        <option value="even">Even across the month</option><option value="scheduled">Follow the schedule</option>
      </select>
      <Button type="button" disabled={save.isPending} onClick={() => save.mutate(false)}>Save target</Button>
      {row.hasPlannedTarget ? <Button type="button" disabled={save.isPending} onClick={() => save.mutate(true)}>Clear target</Button> : null}
      {note ? <span role="status" className="text-xs text-og-sub">{note}</span> : null}
    </div>
  );
}

export function PlannedUsagePage() {
  const api = useAwsApi();
  const qc = useQueryClient();
  const { activeOrganizationId: org, hasPermission } = useOrganization();
  const [month, setMonth] = useState(defaultMonth());
  const canRead = hasPermission("visits.read");
  const key = ["planned-usage", org, month] as const;
  const q = useQuery({
    queryKey: key,
    queryFn: () => api.get<{ settings: UtilSettings | null; rows: UtilRow[] }>("/v1/utilisation", { organizationId: org, monthStart: `${month}-01` }),
    enabled: !!org && canRead && /^\d{4}-\d{2}$/.test(month),
  });
  const refresh = () => { void qc.invalidateQueries({ queryKey: ["planned-usage", org] }); };
  if (!canRead) return <Card className="p-4"><p>You do not have access to utilisation reports.</p></Card>;
  const rows = q.data?.rows ?? [];
  const settings = q.data?.settings ?? null;
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-og-ink">Planned usage</h1>
        <p className="mt-1 text-sm text-og-sub">An authorisation is the most hours a client may receive, not a requirement to use them all. At risk and behind pace are judged against a client's planned target only.</p>
        <p className="mt-1 text-sm text-og-sub">Advisory only: this page does not schedule anyone, change an authorisation, contact a family or change billing.</p>
      </div>
      <Card className="p-3">
        <div className="flex flex-wrap items-end gap-4">
          <label className="text-xs font-semibold text-og-sub">Month<input type="month" className={`${field} mt-1`} value={month} onChange={(e) => setMonth(e.target.value)} /></label>
          {settings ? <p className="text-sm text-og-sub" data-testid="thresholds">Checkpoints on day {settings.checkpointDays.join(", ")}. At risk if projected delivery is below {settings.atRiskPercent}% of the planned target. Behind pace if more than {settings.behindPacePercent}% behind the expected progress.{settings.isDefault ? " (Standard settings.)" : ""}</p> : null}
        </div>
        {settings && hasPermission("organization.update") ? <SettingsEditor key={JSON.stringify(settings)} settings={settings} org={org!} onSaved={refresh} /> : null}
      </Card>
      {q.isLoading ? <p role="status">Loading planned usage…</p> : null}
      {q.isError ? <p role="alert" className="text-red-700">Planned usage could not be loaded. Try again; nothing was changed.</p> : null}
      {q.data && rows.length === 0 ? <p>No clients with authorised time for this month.</p> : null}
      {rows.length > 0 ? (
        <div className="relative overflow-x-auto">
          <table className="min-w-full text-sm" data-testid="planned-usage-table">
            <thead><tr className="text-left text-xs text-og-sub">
              <th className="px-2 py-1">Client</th><th className="px-2 py-1">Service</th><th className="px-2 py-1 text-right">Authorised (maximum)</th><th className="px-2 py-1 text-right">Planned target</th>
              <th className="px-2 py-1 text-right">Scheduled / reserved</th><th className="px-2 py-1 text-right">Worked</th><th className="px-2 py-1 text-right">Verified delivered</th><th className="px-2 py-1 text-right">Billable</th>
              <th className="px-2 py-1 text-right">Authorised remaining</th><th className="px-2 py-1 text-right">Expected by now</th><th className="px-2 py-1 text-right">Ahead / behind</th><th className="px-2 py-1 text-right">Projected</th>
              <th className="px-2 py-1 text-right">Projected use</th><th className="px-2 py-1 text-right">Potential unused</th><th className="px-2 py-1">Status</th>
              {hasPermission("clients.manage") ? <th className="px-2 py-1">Planned target</th> : null}
            </tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={`${r.clientId}-${r.serviceId}-${r.authorizationLineageId ?? ""}`} className="border-t border-og-line align-top" data-testid="planned-usage-row">
                  <td className="px-2 py-1">{clientLabel(r) ?? "—"}</td><td className="px-2 py-1">{r.serviceName}</td>
                  <td className="px-2 py-1 text-right">{dur(r.authorizedMinutes)}</td><td className="px-2 py-1 text-right">{r.hasPlannedTarget ? dur(r.plannedMinutes) : "—"}</td>
                  <td className="px-2 py-1 text-right">{dur(r.scheduledAheadMinutes)}</td><td className="px-2 py-1 text-right">{dur(r.workedMinutes)}</td>
                  <td className="px-2 py-1 text-right">{dur(r.verifiedDeliveredMinutes)}</td><td className="px-2 py-1 text-right">{dur(r.billableMinutes)}</td>
                  <td className="px-2 py-1 text-right">{dur(r.hoursLeftMinutes)}</td>
                  <td className="px-2 py-1 text-right">{r.hasPlannedTarget ? dur(r.expectedByNowMinutes) : "—"}</td><td className="px-2 py-1 text-right">{r.hasPlannedTarget ? signedDuration(r.paceGapMinutes, formatDuration) : "—"}</td>
                  <td className="px-2 py-1 text-right">{dur(r.projectedMinutes)}</td><td className="px-2 py-1 text-right">{percentText(r.projectedUtilisationPercent)}</td><td className="px-2 py-1 text-right">{dur(r.projectedUnusedMinutes)}</td>
                  <td className="px-2 py-1">
                    <span className={r.needsAttention ? "font-semibold" : ""}>{r.needsAttention ? <span aria-hidden="true">● </span> : null}{statusWord(r.status)}</span>
                    {r.attentionReasons.length > 0 ? <ul className="mt-1 list-disc pl-4 text-xs text-og-sub">{r.attentionReasons.map((x) => <li key={x}>{reasonWord(x)}</li>)}</ul> : null}
                  </td>
                  {hasPermission("clients.manage") ? <td className="px-2 py-1"><PlanEditor key={`${r.clientId}-${r.serviceId}-${r.plannedMinutes ?? "none"}`} row={r} org={org!} onSaved={refresh} /></td> : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}
