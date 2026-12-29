// Service delivery: was each scheduled shift actually delivered? One row per shift with the server's classification; this screen only words, groups and links it. The browser never reclassifies a shift.
// A visit finished at a different time the same day is "Completed — Time changed" (not missed). A flexible (EOR) caregiver without a shift is never a missed shift.
// Fixing a time is done where it already lives (Schedule, Visit review, Verification); the only thing written here is the note that records WHY a time changed, which changes neither the schedule nor the visit.
import { RecordOffice } from "./record-office";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Card } from "@carelik/ui";
import { formatDuration } from "@/lib/service-verification";
import { newIdempotencyKey } from "@/lib/sv-backend";
import { useOrganization } from "@/providers/organization-provider";
import { useAwsApi } from "./aws-workspace";
import { clientLabel } from "./name-label";
import { defaultMonth } from "./planned-usage-model";
import { GROUP_LABEL, STATUS_CHOICES, deliveryWord, groupOf, monthRange, type DeliveryGroup, type DeliveryRow } from "./service-delivery-model";
import { KpiCard, KpiRow, StackBar } from "./utilisation-ui";
import { InfoTip } from "./ui/info-tip";

const field = "block max-w-full min-h-11 rounded-md border border-og-line bg-og-card px-2 text-base text-og-ink md:min-h-8 md:text-sm";
const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { weekday: "short", month: "2-digit", day: "2-digit", year: "numeric" });
const clock = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }) : "—");
const GRID = "md:grid md:grid-cols-[minmax(0,1.4fr)_minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1.3fr)_auto] md:items-start md:gap-x-3";
interface Note { id: string; recorded_at: string; recorded_by_name: string; recorded_by_caregiver: boolean; client_requested: boolean; reason: string }

/** Why a visit ran at a different time. Works for ANY visit linked to a shift (not only one already marked "time changed"); the server decides who may record it. */
function TimeChangePanel({ row, org, canRecord }: { row: DeliveryRow; org: string; canRecord: boolean }) {
  const api = useAwsApi();
  const qc = useQueryClient();
  const [reason, setReason] = useState("");
  const [asked, setAsked] = useState(true);
  const [note, setNote] = useState<string | null>(null);
  const notes = useQuery({
    queryKey: ["visit-time-changes", org, row.visitId], retry: false,
    queryFn: async () => (await api.get<{ notes: Note[] }>(`/v1/visits/${encodeURIComponent(row.visitId!)}/time-changes`, { organizationId: org })).notes,
  });
  const save = useMutation({
    mutationFn: async () => { await api.post(`/v1/visits/${row.visitId}/time-change`, { organizationId: org, reason: reason.trim(), clientRequested: asked }, { idempotencyKey: newIdempotencyKey() }); },
    onSuccess: () => { setNote("Changes saved."); setReason(""); void qc.invalidateQueries({ queryKey: ["visit-time-changes", org, row.visitId] }); void qc.invalidateQueries({ queryKey: ["service-delivery", org] }); },
    onError: (e) => setNote(e instanceof Error && e.message ? e.message : "That did not save. Try again."),
  });
  return (
    <div className="mt-1 space-y-2 rounded-md bg-og-bg p-2 md:col-span-full" data-testid="time-change-panel">
      <p className="text-xs text-og-sub">Scheduled {clock(row.startsAt)}–{clock(row.endsAt)}; actual {clock(row.actualStart)}–{clock(row.actualEnd)}. Recording a reason changes neither the schedule nor the visit.</p>
      {(notes.data ?? []).length > 0 ? <ul className="space-y-0.5 text-sm" data-testid="time-change-history">{notes.data!.map((n) => (
        <li key={n.id}>{n.reason} <span className="text-og-sub">· {n.recorded_by_name}{n.recorded_by_caregiver ? " (caregiver)" : " (office)"} · {new Date(n.recorded_at).toLocaleString("en-US", { month: "2-digit", day: "2-digit", year: "numeric", hour: "numeric", minute: "2-digit" })}{n.client_requested ? " · client asked" : ""}</span></li>
      ))}</ul> : null}
      {canRecord ? (
        <form className="flex flex-wrap items-end gap-2" aria-label={`Why the times changed for ${clientLabel(row) ?? "this client"}`} onSubmit={(e) => { e.preventDefault(); if (reason.trim().length >= 3) save.mutate(); else setNote("Say why the times changed (at least 3 characters)."); }}>
          <label className="text-xs font-semibold text-og-sub">Why did the times change?<input className={`${field} mt-1 w-56`} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
          <label className="flex min-h-11 items-center gap-1 text-xs text-og-sub md:min-h-8"><input type="checkbox" className="h-5 w-5" checked={asked} onChange={(e) => setAsked(e.target.checked)} />The client asked</label>
          <Button type="submit" disabled={save.isPending}>Save reason</Button>
          {note ? <span role="status" className="text-xs text-og-sub">{note}</span> : null}
        </form>
      ) : null}
    </div>
  );
}

function Row({ r, org, canRecord }: { r: DeliveryRow; org: string; canRecord: boolean }) {
  const [open, setOpen] = useState(false);
  const changed = !!r.visitId && !!r.actualStart && (r.timeChanged || new Date(r.actualStart).getTime() !== new Date(r.startsAt).getTime());
  return (
    <li className={`border-t border-og-line py-1.5 ${GRID}`} data-testid="service-delivery-row">
      <div className="min-w-0"><p className="truncate text-sm font-semibold text-og-ink">{clientLabel(r) ?? "—"}</p><p className="truncate text-xs text-og-sub">{r.serviceName}</p><RecordOffice code={r.clientCode} /></div>
      <p className="text-sm"><span className="text-og-sub md:hidden">Scheduled </span>{day(r.startsAt)}<br />{clock(r.startsAt)}–{clock(r.endsAt)}</p>
      <p className="min-w-0 truncate text-sm"><span className="text-og-sub md:hidden">Caregiver </span>{r.caregiverName ?? "—"}</p>
      <p className="text-sm"><span className="text-og-sub md:hidden">Actual </span>{r.actualStart ? `${clock(r.actualStart)}–${clock(r.actualEnd)}` : "—"}</p>
      <p className="text-sm tabular-nums"><span className="text-og-sub md:hidden">Delivered </span>{r.deliveredMinutes === null ? "—" : formatDuration(r.deliveredMinutes)} <span className="text-og-sub">of {formatDuration(r.scheduledMinutes)}</span>{r.shortfallMinutes ? <span className="block text-xs text-og-sub">short {formatDuration(r.shortfallMinutes)}</span> : null}</p>
      <p className="text-sm"><span className={r.needsAttention ? "font-semibold" : ""}>{r.needsAttention ? <span aria-hidden="true">● </span> : null}{deliveryWord(r.status)}</span></p>
      <div className="flex flex-wrap items-center gap-x-3 md:justify-end">
        {r.visitId ? <Link className="text-sm font-semibold text-og-link underline" to={`/visits/${r.visitId}`}>Open visit</Link> : null}
        <Link className="text-sm font-semibold text-og-link underline" to="/schedule">Schedule</Link>
        {changed ? <button type="button" className="text-sm font-semibold text-og-link underline" aria-expanded={open} onClick={() => setOpen((v) => !v)}>{open ? "Hide time change" : "Time change"}</button> : null}
      </div>
      {open && r.visitId ? <TimeChangePanel row={r} org={org} canRecord={canRecord} /> : null}
    </li>
  );
}

export function ServiceDeliveryPage() {
  const api = useAwsApi();
  const { activeOrganizationId: org, hasPermission } = useOrganization();
  const [month, setMonth] = useState(defaultMonth());
  const [status, setStatus] = useState("");
  const [attentionOnly, setAttentionOnly] = useState(false);
  const [group, setGroup] = useState<"" | DeliveryGroup>("");
  const [search, setSearch] = useState("");
  const [caregiver, setCaregiver] = useState("");
  const [service, setService] = useState("");
  const [mode, setMode] = useState("");
  const canRead = hasPermission("visits.read");
  const { from, to } = /^\d{4}-\d{2}$/.test(month) ? monthRange(month) : { from: "", to: "" };
  const q = useQuery({
    queryKey: ["service-delivery", org, month, status, attentionOnly],
    queryFn: () => api.get<{ rows: DeliveryRow[] }>("/v1/service-delivery", { organizationId: org, from, to, ...(status ? { status } : {}), ...(attentionOnly ? { attentionOnly: "true" } : {}) }),
    enabled: !!org && canRead && !!from,
  });
  const all = useMemo(() => q.data?.rows ?? [], [q.data]);
  const options = useMemo(() => ({
    caregivers: [...new Set(all.map((r) => r.caregiverName).filter((x): x is string => !!x))].sort(),
    services: [...new Set(all.map((r) => r.serviceName))].sort(),
    modes: [...new Set(all.map((r) => r.schedulingMode).filter((x): x is string => !!x))].sort(),
  }), [all]);
  const rows = useMemo(() => all.filter((r) => (!group || groupOf(r.status) === group) && (!caregiver || r.caregiverName === caregiver) && (!service || r.serviceName === service) && (!mode || r.schedulingMode === mode)
    && (!search.trim() || `${clientLabel(r) ?? ""} ${r.clientCode}`.toLowerCase().includes(search.trim().toLowerCase()))), [all, group, caregiver, service, mode, search]);
  if (!canRead) return <Card className="p-4"><p>You do not have access to service delivery reports.</p></Card>;
  const count = (g: DeliveryGroup) => all.filter((r) => groupOf(r.status) === g).length;
  const scheduledMin = all.filter((r) => r.status !== "cancelled").reduce((t, r) => t + r.scheduledMinutes, 0);
  const deliveredMin = all.reduce((t, r) => t + (r.deliveredMinutes ?? 0), 0);
  const delivered = all.filter((r) => r.status === "completed" || r.status === "completed_time_changed" || r.status === "partial_service").length;
  const pct = scheduledMin > 0 ? Math.round((deliveredMin / scheduledMin) * 100) : null;
  const grouped = (Object.keys(GROUP_LABEL) as DeliveryGroup[]).map((g) => ({ label: GROUP_LABEL[g], value: count(g) }));
  return (
    <div className="space-y-3">
      <div>
        <div className="flex items-center gap-1.5"><h1 className="text-xl font-semibold text-og-ink">Service delivery</h1><InfoTip label="About Service delivery">Each scheduled shift and whether care was delivered. A visit at a different time the same day is Completed — Time changed, not missed. Use the row links to change a schedule or visit.</InfoTip></div>
      </div>
      <KpiRow>
        <KpiCard label="Scheduled shifts" value={all.length} note="this month, all statuses" />
        <KpiCard label="Delivered" value={delivered} note={`of ${all.length} shifts (completed, time changed, partial)`} />
        <KpiCard label="Delivered hours" value={pct === null ? "—" : `${pct}%`} note={`${formatDuration(deliveredMin)} of ${formatDuration(scheduledMin)} scheduled`} />
        <KpiCard label="Needs attention" value={count("attention")} tone={count("attention") > 0 ? "red" : undefined} note={`${count("review")} more need review`} />
        <KpiCard label="Time changed" value={all.filter((r) => r.timeChanged).length} note="same-day, not missed" />
      </KpiRow>
      {all.length > 0 ? <Card className="p-3"><StackBar title="Shifts by group" segments={grouped} /></Card> : null}
      <Card className="p-3">
        <div className="grid grid-cols-2 items-end gap-3 md:grid-cols-4 lg:grid-cols-8" data-testid="delivery-filters">
          <label className="text-xs font-semibold text-og-sub">Month<input type="month" className={`${field} mt-1 w-full`} value={month} onChange={(e) => setMonth(e.target.value)} /></label>
          <label className="text-xs font-semibold text-og-sub">Group<select className={`${field} mt-1 w-full`} value={group} onChange={(e) => setGroup(e.target.value as "" | DeliveryGroup)}><option value="">All groups</option>{(Object.keys(GROUP_LABEL) as DeliveryGroup[]).map((g) => <option key={g} value={g}>{GROUP_LABEL[g]}</option>)}</select></label>
          <label className="min-w-0 text-xs font-semibold text-og-sub">Status<select className={`${field} mt-1 w-full`} value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All</option>{STATUS_CHOICES.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label className="text-xs font-semibold text-og-sub">Client<input className={`${field} mt-1 w-full`} placeholder="Search" value={search} onChange={(e) => setSearch(e.target.value)} /></label>
          <label className="text-xs font-semibold text-og-sub">Caregiver<select className={`${field} mt-1 w-full`} value={caregiver} onChange={(e) => setCaregiver(e.target.value)}><option value="">All</option>{options.caregivers.map((c) => <option key={c} value={c}>{c}</option>)}</select></label>
          <label className="text-xs font-semibold text-og-sub">Service<select className={`${field} mt-1 w-full`} value={service} onChange={(e) => setService(e.target.value)}><option value="">All</option>{options.services.map((c) => <option key={c} value={c}>{c}</option>)}</select></label>
          <label className="text-xs font-semibold text-og-sub">Scheduling type<select className={`${field} mt-1 w-full`} value={mode} onChange={(e) => setMode(e.target.value)}><option value="">All</option>{options.modes.map((c) => <option key={c} value={c}>{c}</option>)}</select></label>
          <label className="flex min-h-11 items-center gap-1 text-sm text-og-ink md:min-h-8"><input type="checkbox" className="h-5 w-5" checked={attentionOnly} onChange={(e) => setAttentionOnly(e.target.checked)} />Needs attention only</label>
        </div>
      </Card>
      {q.isLoading ? <p role="status">Loading service delivery…</p> : null}
      {q.isError ? <p role="alert" className="text-red-700">Service delivery could not be loaded. Try again; nothing was changed.</p> : null}
      {q.data && rows.length === 0 ? <p>No shifts match.</p> : null}
      {rows.length > 0 ? (
        <div data-testid="service-delivery-table">
          <div className={`hidden px-0 pb-1 text-xs font-semibold text-og-sub ${GRID}`} aria-hidden="true"><span>Client · service</span><span>Scheduled</span><span>Caregiver</span><span>Actual</span><span>Delivered</span><span>Status</span><span className="text-right">Go to</span></div>
          <ul>{rows.map((r) => <Row key={r.shiftId} r={r} org={org!} canRecord={hasPermission("visits.manage")} />)}</ul>
          <p className="pt-1 text-xs text-og-sub">{rows.length === all.length ? `${rows.length} shifts` : `${rows.length} of ${all.length} shifts`}</p>
        </div>
      ) : null}
    </div>
  );
}
