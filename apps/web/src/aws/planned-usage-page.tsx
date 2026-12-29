// Planned usage: authorised, planned, scheduled, worked, verified, billable and remaining hours for each client and service in a month, with the owner's checkpoint rules.
// ADVISORY ONLY: nothing on this page creates shifts, changes an authorisation, contacts a family or changes billing. Reads GET /v1/utilisation (permission and agency are enforced by the server);
// a planned target needs clients.manage, the thresholds need organization.update. Names are shown only where the server returns them.
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Card } from "@carelik/ui";
import { formatDuration } from "@/lib/service-verification";
import { Link } from "react-router-dom";
import { useOrganization } from "@/providers/organization-provider";
import { useAwsApi } from "./aws-workspace";
import { clientLabel } from "./name-label";
import { KpiCard, KpiRow, CompareBars } from "./utilisation-ui";
import { defaultMonth, hoursText, minutesFromHours, percentText, reasonWord, statusWord, type UtilRow, type UtilSettings } from "./planned-usage-model";
import { InfoTip } from "./ui/info-tip";
import { HelpLine } from "./ui/help-line";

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

/** The one Edit plan action: opens only for the row asked for, saves, then the list is re-read from the server so the saved figure is what is shown after a refresh. */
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

const GROUPS: Record<string, string[]> = {
  attention: ["over_authorization", "projected_over", "at_risk", "behind_pace"],
  ontrack: ["on_track"],
  untargeted: ["no_planned_target", "monitoring", "not_started"],
  closed: ["month_closed", "no_authorized_time"],
};
const GROUP_WORD: Record<string, string> = { attention: "Needs attention", ontrack: "On track", untargeted: "No target / monitoring", closed: "Closed / no authorisation" };
const groupOfStatus = (s: string) => Object.keys(GROUPS).find((g) => GROUPS[g]!.includes(s)) ?? "untargeted";
const pct = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 100) : null);

export function PlannedUsagePage() {
  const api = useAwsApi();
  const qc = useQueryClient();
  const { activeOrganizationId: org, hasPermission } = useOrganization();
  const [month, setMonth] = useState(defaultMonth());
  const [group, setGroup] = useState("");
  const [search, setSearch] = useState("");
  const [service, setService] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const canRead = hasPermission("visits.read");
  const q = useQuery({
    queryKey: ["planned-usage", org, month],
    queryFn: () => api.get<{ settings: UtilSettings | null; rows: UtilRow[] }>("/v1/utilisation", { organizationId: org, monthStart: `${month}-01` }),
    enabled: !!org && canRead && /^\d{4}-\d{2}$/.test(month),
  });
  const refresh = () => { void qc.invalidateQueries({ queryKey: ["planned-usage", org] }); };
  const all = useMemo(() => q.data?.rows ?? [], [q.data]);
  const settings = q.data?.settings ?? null;
  const services = useMemo(() => [...new Set(all.map((r) => r.serviceName))].sort(), [all]);
  const rows = useMemo(() => all.filter((r) => (!group || groupOfStatus(r.status) === group) && (!service || r.serviceName === service)
    && (!search.trim() || `${clientLabel(r) ?? ""} ${r.clientCode}`.toLowerCase().includes(search.trim().toLowerCase()))), [all, group, service, search]);
  if (!canRead) return <Card className="p-4"><p>You do not have access to utilisation reports.</p></Card>;
  const sum = (f: (r: UtilRow) => number) => all.reduce((t, r) => t + f(r), 0);
  const authorized = sum((r) => r.authorizedMinutes);
  const verified = sum((r) => r.verifiedDeliveredMinutes);
  const projected = sum((r) => r.projectedMinutes);
  const targeted = all.filter((r) => r.hasPlannedTarget);
  const planned = targeted.reduce((t, r) => t + (r.plannedMinutes ?? 0), 0);
  const attention = all.filter((r) => r.needsAttention).length;
  const authUtil = pct(projected, authorized);
  const planAch = pct(targeted.reduce((t, r) => t + r.projectedMinutes, 0), planned);
  const chartRows = [...all].sort((a, b) => b.authorizedMinutes - a.authorizedMinutes).slice(0, 8).map((r) => ({
    key: `${r.clientId}-${r.serviceId}`, label: `${clientLabel(r) ?? "—"} · ${r.serviceName}`, max: Math.max(r.authorizedMinutes, r.projectedMinutes, 1),
    values: [r.plannedMinutes ?? 0, r.verifiedDeliveredMinutes, r.projectedMinutes], texts: [r.hasPlannedTarget ? formatDuration(r.plannedMinutes ?? 0) : "no target", formatDuration(r.verifiedDeliveredMinutes), formatDuration(r.projectedMinutes)],
  }));
  const GRID = "md:grid md:grid-cols-[minmax(0,1.5fr)_repeat(5,minmax(0,1fr))_minmax(0,1.3fr)_auto] md:items-start md:gap-x-3";
  return (
    <div className="space-y-3">
      <div>
        <div className="flex items-center gap-1.5"><h1 className="text-xl font-semibold text-og-ink">Planned usage</h1><InfoTip label="About Planned usage">An authorisation is a maximum, not a requirement to use it all. At risk and behind pace use the planned target only. Advisory only: nothing here schedules anyone, changes an authorisation, contacts a family or changes billing.</InfoTip></div>
      </div>
      <KpiRow>
        <KpiCard label="Authorised (maximum)" value={dur(authorized)} note={`${all.length} client-service lines`} />
        <KpiCard label="Planned target" value={targeted.length ? dur(planned) : "—"} note={`${targeted.length} of ${all.length} lines have a target`} />
        <KpiCard label="Verified delivered" value={dur(verified)} note={authorized > 0 ? `${pct(verified, authorized)}% of authorised` : undefined} />
        <KpiCard label="Projected use" value={authUtil === null ? "—" : `${authUtil}%`} note={`of authorised; ${planAch === null ? "no targets" : `${planAch}% of planned target`}`} />
        <KpiCard label="Needing attention" value={attention} tone={attention > 0 ? "red" : undefined} note="status shown on each row" />
      </KpiRow>
      {chartRows.length > 0 ? <Card className="p-3"><CompareBars title="Planned target, verified delivered and projected (largest authorisations)" series={["Planned target", "Verified delivered", "Projected"]} rows={chartRows} /></Card> : null}
      <Card className="p-3">
        <div className="grid grid-cols-2 items-end gap-3 md:grid-cols-5">
          <label className="text-xs font-semibold text-og-sub">Month<input type="month" className={`${field} mt-1 w-full`} value={month} onChange={(e) => setMonth(e.target.value)} /></label>
          <label className="text-xs font-semibold text-og-sub">Status group<select className={`${field} mt-1 w-full`} value={group} onChange={(e) => setGroup(e.target.value)}><option value="">All</option>{Object.entries(GROUP_WORD).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label className="text-xs font-semibold text-og-sub">Service<select className={`${field} mt-1 w-full`} value={service} onChange={(e) => setService(e.target.value)}><option value="">All</option>{services.map((x) => <option key={x} value={x}>{x}</option>)}</select></label>
          <label className="text-xs font-semibold text-og-sub">Client<input className={`${field} mt-1 w-full`} placeholder="Search" value={search} onChange={(e) => setSearch(e.target.value)} /></label>
          {settings ? <button type="button" className="min-h-11 text-left text-sm font-semibold text-og-link underline md:min-h-8" aria-expanded={showSettings} onClick={() => setShowSettings((v) => !v)}>{showSettings ? "Hide monitoring settings" : "Monitoring settings"}</button> : null}
        </div>
        {settings && showSettings ? (
          <div className="mt-2">
            <div data-testid="thresholds"><HelpLine>Checkpoints on day {settings.checkpointDays.join(", ")}. At risk if projected delivery is below {settings.atRiskPercent}% of the planned target. Behind pace if more than {settings.behindPacePercent}% behind the expected pace.</HelpLine></div>
            {hasPermission("organization.update") ? <SettingsEditor key={JSON.stringify(settings)} settings={settings} org={org!} onSaved={refresh} /> : null}
          </div>
        ) : null}
      </Card>
      {q.isLoading ? <p role="status">Loading planned usage…</p> : null}
      {q.isError ? <p role="alert" className="text-red-700">Planned usage could not be loaded. Try again; nothing was changed.</p> : null}
      {q.data && all.length === 0 ? <p>No clients with authorised time for this month.</p> : null}
      {q.data && all.length > 0 && rows.length === 0 ? <p>No lines match.</p> : null}
      {rows.length > 0 ? (
        <div data-testid="planned-usage-table">
          <div className={`hidden pb-1 text-xs font-semibold text-og-sub ${GRID}`} aria-hidden="true"><span>Client · service</span><span className="text-right">Authorised</span><span className="text-right">Planned</span><span className="text-right">Verified</span><span className="text-right">Remaining</span><span className="text-right">Projected</span><span>Status</span><span /></div>
          <ul>
            {rows.map((r) => {
              const id = `${r.clientId}-${r.serviceId}-${r.authorizationLineageId ?? ""}`;
              return (
                <li key={id} className={`border-t border-og-line py-1.5 ${GRID}`} data-testid="planned-usage-row">
                  <div className="min-w-0"><p className="truncate text-sm font-semibold text-og-ink">{clientLabel(r) ?? "—"}</p><p className="truncate text-xs text-og-sub">{r.serviceName}</p></div>
                  <p className="text-sm tabular-nums md:text-right"><span className="text-og-sub md:hidden">Authorised </span>{dur(r.authorizedMinutes)}</p>
                  <p className="text-sm tabular-nums md:text-right"><span className="text-og-sub md:hidden">Planned </span>{r.hasPlannedTarget ? dur(r.plannedMinutes) : "—"}</p>
                  <p className="text-sm tabular-nums md:text-right"><span className="text-og-sub md:hidden">Verified </span>{dur(r.verifiedDeliveredMinutes)}</p>
                  <p className="text-sm tabular-nums md:text-right"><span className="text-og-sub md:hidden">Remaining </span>{dur(r.hoursLeftMinutes)}</p>
                  <p className="text-sm tabular-nums md:text-right"><span className="text-og-sub md:hidden">Projected </span>{dur(r.projectedMinutes)} <span className="text-og-sub">{percentText(r.projectedUtilisationPercent)}</span></p>
                  <div>
                    <span className={r.needsAttention ? "text-sm font-semibold" : "text-sm"}>{r.needsAttention ? <span aria-hidden="true">● </span> : null}{statusWord(r.status)}</span>
                    {r.attentionReasons.length > 0 ? <ul className="list-disc pl-4 text-xs text-og-sub">{r.attentionReasons.map((x) => <li key={x}>{reasonWord(x)}</li>)}</ul> : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 md:justify-end">
                    <Link className="text-sm font-semibold text-og-link underline" to={`/clients/${r.clientId}`}>Client</Link>
                    {hasPermission("clients.manage") ? <button type="button" className="text-sm font-semibold text-og-link underline" aria-expanded={editing === id} onClick={() => setEditing(editing === id ? null : id)}>Edit plan</button> : null}
                  </div>
                  {editing === id && hasPermission("clients.manage") ? <div className="mt-1 rounded-md bg-og-bg p-2 md:col-span-full"><PlanEditor key={`${r.clientId}-${r.serviceId}-${r.plannedMinutes ?? "none"}`} row={r} org={org!} onSaved={refresh} /></div> : null}
                </li>
              );
            })}
          </ul>
          <p className="pt-1 text-xs text-og-sub">Also tracked per line: scheduled/reserved {formatDuration(sum((r) => r.scheduledAheadMinutes))}, worked {formatDuration(sum((r) => r.workedMinutes))}, billable {formatDuration(sum((r) => r.billableMinutes))} (all lines, this month).</p>
        </div>
      ) : null}
    </div>
  );
}
