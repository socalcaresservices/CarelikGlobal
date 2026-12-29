// Planned usage: authorised, planned, scheduled, worked, verified, billable and remaining hours for each client and service in a month, with the owner's checkpoint rules.
// ADVISORY ONLY: nothing on this page creates shifts, changes an authorisation, contacts a family or changes billing. Reads GET /v1/utilisation (permission and agency are enforced by the server);
// a planned target needs clients.manage, the thresholds need organization.update. Names are shown only where the server returns them.
import { useMemo, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Card } from "@carelik/ui";
import { formatDuration } from "@/lib/service-verification";
import { Link } from "react-router-dom";
import { useOrganization } from "@/providers/organization-provider";
import { useAwsApi } from "./aws-workspace";
import { clientLabel } from "./name-label";
import { useOffices, usePeopleFacets } from "./offices-data";
import { defaultMonth, hoursText, minutesFromHours, percentText, reasonWord, statusWord, type UtilRow, type UtilSettings } from "./planned-usage-model";
import { InfoTip } from "./ui/info-tip";
import { HelpLine } from "./ui/help-line";
import { confirmLeave, saveFailed, useUnsavedChanges } from "./unsaved-changes";
import { LeaveGuard, UnsavedNote } from "./unsaved-changes-ui";

const field = "block min-h-11 rounded-md border border-og-line bg-og-card px-2 text-base text-og-ink md:min-h-8 md:text-sm";
const dur = (m: number | null | undefined) => (m === null || m === undefined ? "—" : formatDuration(m));
const failText = saveFailed;

function SettingsEditor({ settings, org, onSaved }: { settings: UtilSettings; org: string; onSaved: () => void }) {
  const api = useAwsApi();
  const [days, setDays] = useState(settings.checkpointDays.join(", "));
  const [risk, setRisk] = useState(String(settings.atRiskPercent));
  const [behind, setBehind] = useState(String(settings.behindPacePercent));
  const [note, setNote] = useState<string | null>(null);
  const [base, setBase] = useState({ days, risk, behind });   // what the server last confirmed
  const save = useMutation({
    mutationFn: async () => {
      const list = days.split(",").map((d) => d.trim()).filter(Boolean).map(Number);
      if (list.length < 1 || list.length > 6 || list.some((d) => !Number.isInteger(d) || d < 1 || d > 31)) throw new Error("Enter 1 to 6 checkpoint days between 1 and 31, separated by commas.");
      const r = Number(risk), b = Number(behind);
      if (!Number.isInteger(r) || r < 1 || r > 100 || !Number.isInteger(b) || b < 1 || b > 100) throw new Error("The percentages must be whole numbers from 1 to 100.");
      await api.post("/v1/utilisation/settings", { organizationId: org, checkpointDays: list, atRiskPercent: r, behindPacePercent: b });
    },
    onSuccess: () => { setNote("Changes saved"); setBase({ days, risk, behind }); onSaved(); },
    onError: (e) => setNote(failText(e)),
  });
  const dirty = days !== base.days || risk !== base.risk || behind !== base.behind;
  useUnsavedChanges(dirty);
  return (
    <form className="mt-2 flex flex-wrap items-end gap-3" aria-label="Utilisation thresholds" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
      <label className="text-xs font-semibold text-og-sub">Checkpoint days<input className={`${field} mt-1 w-40`} value={days} onChange={(e) => setDays(e.target.value)} /></label>
      <label className="text-xs font-semibold text-og-sub">At risk below (% of planned)<input className={`${field} mt-1 w-28`} inputMode="numeric" value={risk} onChange={(e) => setRisk(e.target.value)} /></label>
      <label className="text-xs font-semibold text-og-sub">Behind pace by more than (%)<input className={`${field} mt-1 w-28`} inputMode="numeric" value={behind} onChange={(e) => setBehind(e.target.value)} /></label>
      <Button type="submit" disabled={save.isPending || !dirty}>{save.isPending ? "Saving..." : "Save thresholds"}</Button>
      {save.isError && note ? <p role="alert" className="text-sm text-red-800">{note}</p> : dirty && !save.isPending ? <UnsavedNote show /> : note ? <p role="status" className="text-sm text-og-sub">{note}</p> : null}
    </form>
  );
}

/** The one Edit plan action: opens only for the row asked for, saves, then the list is re-read from the server so the saved figure is what is shown after a refresh. */
function PlanEditor({ row, org, onSaved }: { row: UtilRow; org: string; onSaved: () => void }) {
  const api = useAwsApi();
  const [hours, setHours] = useState(hoursText(row.plannedMinutes));
  const [pattern, setPattern] = useState(row.planPattern === "scheduled" ? "scheduled" : "even");
  const [note, setNote] = useState<string | null>(null);
  const [base, setBase] = useState({ hours, pattern });   // what the server last confirmed
  const dirty = hours !== base.hours || pattern !== base.pattern;
  useUnsavedChanges(dirty);
  const save = useMutation({
    mutationFn: async (clear: boolean) => {
      const minutes = clear ? null : minutesFromHours(hours);
      if (minutes === undefined) throw new Error("Enter the planned hours as a number, for example 40 or 12.5.");
      await api.post("/v1/utilisation/plans", { organizationId: org, clientId: row.clientId, serviceId: row.serviceId, plannedMinutes: minutes, pattern });
    },
    onSuccess: (_d, clear) => { setNote(clear ? "Changes saved. Target cleared." : "Changes saved"); const h = clear ? "" : hours; if (clear) setHours(""); setBase({ hours: h, pattern }); onSaved(); },
    onError: (e) => setNote(failText(e)),
  });
  return (
    <div className="flex flex-wrap items-center gap-2">
      <label className="sr-only" htmlFor={`plan-${row.clientId}-${row.serviceId}`}>Planned hours for {clientLabel(row) ?? "this client"}, {row.serviceName}</label>
      <input id={`plan-${row.clientId}-${row.serviceId}`} className={`${field} w-24`} inputMode="decimal" value={hours} placeholder="hours" onChange={(e) => setHours(e.target.value)} />
      <select className={field} aria-label="How planned hours are spread" value={pattern} onChange={(e) => setPattern(e.target.value)}>
        <option value="even">Even across the month</option><option value="scheduled">Follow the schedule</option>
      </select>
      <Button type="button" disabled={save.isPending || !dirty} onClick={() => save.mutate(false)}>{save.isPending ? "Saving..." : "Save target"}</Button>
      {row.hasPlannedTarget ? <Button type="button" disabled={save.isPending} onClick={() => save.mutate(true)}>Clear target</Button> : null}
      {save.isError && note ? <span role="alert" className="text-xs text-red-800">{note}</span> : dirty && !save.isPending ? <UnsavedNote show /> : note ? <span role="status" className="text-xs text-og-sub">{note}</span> : null}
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
  const [showAll, setShowAll] = useState(false);
  const { offices, available: officesAvailable } = useOffices();
  const facets = usePeopleFacets(officesAvailable);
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
  const targeted = all.filter((r) => r.hasPlannedTarget);
  const planned = targeted.reduce((t, r) => t + (r.plannedMinutes ?? 0), 0);
  const attention = all.filter((r) => r.needsAttention).length;
  const untargeted = all.length - targeted.length;
  // A line that needs attention is never hidden just because it has no target.
  const listed = rows.filter((r) => showAll || r.hasPlannedTarget || r.needsAttention);
  const officeName = (clientId: string) => {
    const id = facets.clientOffices.get(clientId)?.[0];
    return offices.find((o) => o.officeId === id)?.name ?? "Not added yet";
  };
  const showOffice = officesAvailable && facets.ready;
  const canPlan = hasPermission("clients.manage");
  const GRID = showOffice
    ? "md:grid md:grid-cols-[minmax(0,2.2fr)_minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.1fr)_minmax(0,2.6fr)] md:items-center md:gap-x-4"
    : "md:grid md:grid-cols-[minmax(0,2.4fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.1fr)_minmax(0,2.8fr)] md:items-center md:gap-x-4";
  return (
    <div className="space-y-3.5">
      <LeaveGuard page="this page" />
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1.5"><h1 className="text-[22px] font-bold leading-tight text-og-ink">Planned usage</h1><InfoTip label="About Planned usage">An authorisation is a maximum, not a requirement to use it all. At risk and behind pace use the planned target only. Advisory only: nothing here schedules anyone, changes an authorisation, contacts a family or changes billing.</InfoTip></div>
        <label className="ml-auto flex items-center gap-2 text-xs font-semibold text-og-sub">Month<input type="month" className={field} value={month} onChange={(e) => setMonth(e.target.value)} /></label>
      </div>
      <Card className="px-[18px] py-3.5">
        <dl className="grid grid-cols-2 gap-y-3 sm:flex">
          <Stat label="Authorized" value={dur(authorized)} />
          <Stat label="Planned target" value={targeted.length ? dur(planned) : "—"} />
          <Stat label="Delivered" value={dur(verified)} />
          <Stat label="Needs attention" value={attention} />
        </dl>
      </Card>
      {q.isLoading ? <p role="status">Loading planned usage…</p> : null}
      {q.isError ? <p role="alert" className="text-red-700">Planned usage could not be loaded. Try again; nothing was changed.</p> : null}
      {q.data && all.length === 0 ? <p>No clients with authorised time for this month.</p> : null}
      {q.data && all.length > 0 && rows.length === 0 ? <p>No lines match.</p> : null}
      {all.length > 0 ? (
        <Card className="min-w-0 p-0" data-testid="planned-usage-table">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-og-line px-[18px] py-2.5">
            {untargeted > 0 ? (
              <>
                <span className="whitespace-nowrap rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-900"><span aria-hidden="true">! </span>{untargeted} of {all.length} have no target</span>
                <span className="min-w-0 flex-[1_1_260px] text-sm">Without a target, Ogevia cannot tell who is falling behind.</span>
                <Button type="button" className="min-h-11 w-full sm:min-h-[38px] sm:w-auto" aria-pressed={showAll} onClick={() => setShowAll((v) => !v)}>{showAll ? "Show targets only" : canPlan ? "Set targets" : "Show all"}</Button>
              </>
            ) : <span className="min-h-[38px] flex-1 text-sm font-semibold leading-[38px]">Every line has a target</span>}
          </div>
          {listed.length > 0 ? (
            <>
              <div className={`hidden border-b border-og-line px-[18px] py-2 text-xs font-semibold text-og-sub ${GRID}`} aria-hidden="true"><span>Client and service</span>{showOffice ? <span>Office</span> : null}<span>Target</span><span>Delivered</span><span>Projected</span><span>Progress to target</span></div>
              <ul>
                {listed.map((r) => {
                  const id = `${r.clientId}-${r.serviceId}-${r.authorizationLineageId ?? ""}`;
                  const progress = r.hasPlannedTarget && r.plannedMinutes ? Math.round((r.projectedMinutes / r.plannedMinutes) * 100) : null;
                  const name = clientLabel(r) ?? "—";
                  return (
                    <li key={id} className={`border-b border-og-line px-[18px] py-2.5 last:border-b-0 ${GRID}`} data-testid="planned-usage-row">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-og-ink"><Link className="hover:underline" to={`/clients/${r.clientId}`}>{name}</Link> · {r.serviceName}</p>
                        <p className="text-xs text-og-sub">{r.needsAttention ? <span aria-hidden="true">● </span> : null}{statusWord(r.status)}{r.attentionReasons.length > 0 ? `: ${r.attentionReasons.map(reasonWord).join("; ")}` : ""}</p>
                        {canPlan ? <button type="button" className="min-h-11 text-xs font-semibold text-og-link underline md:min-h-6" aria-expanded={editing === id} onClick={() => confirmLeave(() => setEditing(editing === id ? null : id))}>Edit plan</button> : null}
                      </div>
                      {showOffice ? <Cell label="Office">{officeName(r.clientId)}</Cell> : null}
                      <Cell label="Target">{r.hasPlannedTarget ? dur(r.plannedMinutes) : "—"}</Cell>
                      <Cell label="Delivered">{dur(r.verifiedDeliveredMinutes)}</Cell>
                      <Cell label="Projected">{dur(r.projectedMinutes)}</Cell>
                      <Cell label="Progress to target">
                        {progress === null ? <span className="text-og-sub">No target</span> : (
                          <span className="flex items-center gap-2.5">
                            <span role="img" aria-label={`Projected to reach ${progress} percent of target`} className="h-2.5 min-w-16 flex-1 overflow-hidden rounded-full bg-slate-200"><span className={`block h-full rounded-full ${r.needsAttention ? "bg-orange-700" : "bg-og-link"}`} style={{ width: `${Math.min(progress, 100)}%` }} /></span>
                            <b className="tabular-nums">{progress}%</b>
                          </span>
                        )}
                      </Cell>
                      {editing === id && canPlan ? (
                        <div className="mt-2 rounded-md bg-og-bg p-2 md:col-span-full">
                          <p className="mb-1.5 text-xs text-og-sub">Authorized {dur(r.authorizedMinutes)} · Remaining {dur(r.hoursLeftMinutes)} · Projected use {percentText(r.projectedUtilisationPercent)}</p>
                          <PlanEditor key={`${r.clientId}-${r.serviceId}-${r.plannedMinutes ?? "none"}`} row={r} org={org!} onSaved={refresh} />
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </>
          ) : null}
        </Card>
      ) : null}
      <details className="rounded-og border border-og-line bg-og-card">
        <summary className="flex min-h-11 cursor-pointer items-center px-[18px] text-sm font-semibold text-og-link">Filters and monitoring settings</summary>
        <div className="border-t border-og-line p-3">
        <div className="grid grid-cols-2 items-end gap-3 md:grid-cols-4">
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
        </div>
      </details>
      {all.length > 0 ? <p className="text-xs text-og-sub">Also tracked (all lines, this month): scheduled/reserved {formatDuration(sum((r) => r.scheduledAheadMinutes))}, worked {formatDuration(sum((r) => r.workedMinutes))}, billable {formatDuration(sum((r) => r.billableMinutes))}.</p> : null}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: ReactNode }) {
  return <div className="border-og-line sm:border-l sm:px-5 sm:first:border-l-0 sm:first:pl-0" data-testid="kpi"><dt className="text-[13px] text-og-sub">{label}</dt><dd className="text-base font-bold text-og-ink">{value}</dd></div>;
}

function Cell({ label, children }: { label: string; children: ReactNode }) {
  return <div className="grid grid-cols-[116px_minmax(0,1fr)] items-center gap-2.5 py-0.5 text-sm tabular-nums md:block md:py-0"><span className="text-[13px] text-og-sub md:sr-only">{label}</span><div>{children}</div></div>;
}
