import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { Button } from "@carelik/ui";
import { useOrganization } from "@/providers/organization-provider";
import { useAttentionCounts, useAwsApi } from "./aws-workspace";
import { useAgencyClock } from "./agency-clock";
import { useHomeIssues } from "./home-data";
import { ACTIVE_FILTERS, DISPLAY_BADGE, DISPLAY_LABEL, filterOptions, monthGrid, stateOfShift, type CalendarView, type ShiftFilters } from "./schedule-model";
import type { Shift } from "./schedule-page";
import { useCaregivers } from "./care-team-admin";
import { nameWithCode } from "./name-label";
import { eligibleReplacements, type Candidate, type Matches } from "./replacement-model";
import { HelpLine } from "./ui/help-line";
import { formatDuration } from "./billing-format";
import { ShiftColorMark } from "./schedule-color";

export function ViewTabs({ view, onChange }: { view: CalendarView; onChange: (v: CalendarView) => void }) {
  return (
    <div role="group" aria-label="Calendar view" className="inline-flex overflow-hidden rounded-lg border border-slate-300">
      {(["day", "week", "month", "list"] as const).map((v) => (
        <button key={v} type="button" aria-pressed={view === v} onClick={() => onChange(v)} className={`min-h-[44px] px-4 text-sm font-semibold md:min-h-[40px] ${view === v ? "bg-og-accent text-og-on-accent" : "bg-og-card text-slate-900 hover:bg-slate-50"}`}>
          {v === "day" ? "Day" : v === "week" ? "Week" : v === "month" ? "Month" : "List"}
        </button>
      ))}
    </div>
  );
}

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
/** One visit inside a client's month: time, service, caregiver, scheduled and worked time, and what happened. */
function MonthVisit({ s }: { s: Shift }) {
  const { time } = useAgencyClock();
  const state = stateOfShift(s);
  return (
    <li data-testid="month-visit" className="space-y-0.5 rounded border border-slate-200 bg-white p-1 text-xs text-slate-800">
      <p className="font-semibold text-slate-900"><ShiftColorMark shift={s} />{time(s.startsAt)}–{time(s.endsAt)}</p>
      <p>{s.serviceName ?? "Service"}</p>
      <p>{s.caregiverRecordId ? nameWithCode(s.caregiverName, s.caregiverCode, s.caregiverDuplicateName) : "No caregiver"}</p>
      <p>Scheduled {formatDuration(s.reservedMinutes)}{s.visitWorkedMinutes != null ? <> · Worked {formatDuration(s.visitWorkedMinutes)}</> : null}</p>
      <p><span className={`inline-block rounded-full px-1.5 py-0.5 ${DISPLAY_BADGE[state] ?? "bg-slate-200 text-slate-800"}`}>{DISPLAY_LABEL[state] ?? state}</span></p>
    </li>
  );
}
const byServiceThenTime = (a: Shift, b: Shift) => (a.serviceName ?? "").localeCompare(b.serviceName ?? "") || a.startsAt.localeCompare(b.startsAt);

/**
 * One month. With every client in view: a button per day showing how many visits and how many need a caregiver, so it stays readable
 * however many caregivers there are. With one client in view: each day lists that client's visits (service, caregiver, scheduled and
 * worked time, status), a record of the month's service. Choosing a day opens it. Days outside the month are empty.
 */
export function MonthGrid({ anchor, shifts, onPickDay }: { anchor: string; shifts: Shift[]; onPickDay: (d: string) => void }) {
  const byDay = new Map<string, Shift[]>();
  for (const s of shifts) byDay.set(s.localDate, [...(byDay.get(s.localDate) ?? []), s]);
  const oneClient = shifts.length > 0 && shifts.every((s) => s.clientId === shifts[0]?.clientId);
  const days = [...byDay.keys()].sort();
  return (
    <>
    {oneClient ? (
      <ol data-testid="month-days" aria-label="Visits this month" className="space-y-2 md:hidden">
        {days.map((d) => (
          <li key={d} className="rounded-lg border border-slate-200 bg-og-card p-2">
            <button type="button" onClick={() => onPickDay(d)} className="min-h-[44px] text-left text-sm font-semibold text-slate-900 underline">{d.slice(5, 7)}/{d.slice(8)}/{d.slice(0, 4)}</button>
            <ul className="space-y-1">{[...(byDay.get(d) ?? [])].sort(byServiceThenTime).map((s) => <MonthVisit key={s.shiftId} s={s} />)}</ul>
          </li>
        ))}
      </ol>
    ) : null}
    <div role="grid" aria-label="Month" data-testid="month-grid" className={`overflow-hidden rounded-lg border border-slate-200 bg-og-card${oneClient ? " hidden md:block" : ""}`}>
      <div role="row" className="grid grid-cols-7 border-b border-slate-200 bg-slate-50 text-center text-xs font-semibold text-slate-700">
        {WEEKDAYS.map((d) => <div key={d} role="columnheader" className="py-1">{d}</div>)}
      </div>
      {monthGrid(anchor).map((week, i) => (
        <div role="row" key={i} className="grid grid-cols-7">
          {week.map((d, j) => {
            if (!d) return <div role="gridcell" key={j} className="min-h-[56px] border-b border-r border-slate-100 bg-slate-50/50" />;
            const list = byDay.get(d) ?? [];
            const open = list.filter((s) => stateOfShift(s) === "needs_coverage").length;
            const label = `${d}: ${list.length} visit${list.length === 1 ? "" : "s"}${open ? `, ${open} need${open === 1 ? "s" : ""} coverage` : ""}`;
            return (
              <div role="gridcell" key={j} className="min-w-0 border-b border-r border-slate-100">
                <button type="button" aria-label={label} onClick={() => onPickDay(d)} className={`flex w-full flex-col items-start gap-0.5 p-1 text-left hover:bg-slate-50 ${oneClient ? "min-h-[28px]" : "min-h-[56px]"}`}>
                  <span className="text-xs font-semibold text-slate-900">{Number(d.slice(8))}</span>
                  {!oneClient && list.length > 0 ? <span className="text-xs text-slate-700">{list.length}</span> : null}
                  {!oneClient && open > 0 ? <span className="text-xs font-bold text-red-700"><span aria-hidden="true">● </span>{open}</span> : null}
                </button>
                {oneClient && list.length > 0 ? <ul className="space-y-1 px-1 pb-1">{[...list].sort(byServiceThenTime).map((s) => <MonthVisit key={s.shiftId} s={s} />)}</ul> : null}
              </div>
            );
          })}
        </div>
      ))}
    </div>
    </>
  );
}

export function SchedulingOverview() {
  const api = useAwsApi();
  const { activeOrganizationId } = useOrganization();
  const { today } = useAgencyClock();
  const issues = useHomeIssues();
  const counts = useAttentionCounts(); // the Scheduling badge's own number (server count)
  const todays = useQuery({
    queryKey: ["aws-shifts", activeOrganizationId, today, today],
    queryFn: async () => (await api.get<{ shifts: Shift[] }>("/v1/shifts", { organizationId: activeOrganizationId, from: today, to: today })).shifts,
    enabled: !!activeOrganizationId,
  });
  const list = (todays.data ?? []).filter((s) => stateOfShift(s) !== "cancelled");
  const uncoveredToday = list.filter((s) => stateOfShift(s) === "needs_coverage").length;
  const rows = issues.data?.issues ?? [];
  const urgent = rows.filter((i) => i.severity !== "routine");
  const num = "font-og-mono font-semibold tabular-nums";
  return (
    <section aria-label="Scheduling overview" data-testid="scheduling-overview" className="flex flex-wrap items-center gap-x-5 gap-y-0 rounded-lg border border-slate-200 bg-og-card px-3 py-1 text-sm">
      <p><span className="text-slate-600">Today </span><span className={`${num} text-slate-950`}>{todays.isError ? "—" : list.length}</span><span className="text-slate-600"> visits</span></p>
      <p><span className="text-slate-600">Today, no caregiver </span><span className={`${num} ${uncoveredToday ? "text-red-700" : "text-slate-950"}`}>{todays.isError ? "—" : uncoveredToday}</span></p>
      {counts.data?.scheduling ? <p data-testid="scheduling-now"><span className="text-slate-600" title="Shifts that start within 48 hours or have already started and still need staffing action">Need action now </span><span className={`${num} ${counts.data.scheduling.critical ? "text-red-700" : "text-slate-950"}`}>{counts.data.scheduling.count}</span></p> : null}
      <p><span className="text-slate-600">Urgent exceptions </span><span className={`${num} text-slate-950`}>{issues.isError ? "—" : urgent.length}</span> <Link className="ml-1 inline-flex min-h-11 items-center font-semibold underline md:min-h-6 md:min-h-8" to="/action-needed">See all</Link></p>
      {todays.isError || issues.isError ? <p role="status" className="basis-full text-red-700">Some figures could not be loaded. They show — and are not zero.</p> : null}
    </section>
  );
}

export function FilterBar({ shifts, filters, onChange, hidden = 0 }: { shifts: Shift[]; filters: ShiftFilters; onChange: (f: ShiftFilters) => void; hidden?: number }) {
  const [open, setOpen] = useState(false);
  const active = [filters.caregiver, filters.client, filters.service, filters.state].filter(Boolean).length + (filters.show === (filters.client ? "all" : "active") ? 0 : 1);   // with one client chosen, showing everything is the starting point, not a filter
  const o = open ? filterOptions(shifts) : null;
  const sel = (label: string, key: "caregiver" | "client" | "service" | "state", opts: Array<[string, string]>, extra?: Array<[string, string]>) => (
    <label className="text-xs font-medium text-slate-600">{label}
      <select value={filters[key as "caregiver" | "client" | "service" | "state"]} onChange={(e) => onChange({ ...filters, [key]: e.target.value })} className="mt-1 block min-h-11 w-full rounded-lg border border-slate-300 bg-og-card px-2 py-1 text-sm text-slate-900 md:min-h-9">
        <option value="">All</option>{[...(extra ?? []), ...opts].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </label>
  );
  return (
    <div className={open ? "basis-full space-y-2" : "space-y-2"} data-testid="shift-filters">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="inline-flex min-h-[44px] items-center text-sm font-semibold text-slate-900 underline md:min-h-[32px]">{open ? "Hide filters" : active ? `Filters (${active} on)` : "Filters"}</button>
        {active > 0 ? <Button type="button" variant="secondary" className="min-h-11" onClick={() => onChange(ACTIVE_FILTERS)}>Clear filters</Button> : null}
      </div>
      {filters.show === "active" && hidden > 0 ? (
        <p className="text-sm text-slate-600" data-testid="history-hint">{hidden} finished {hidden === 1 ? "shift is" : "shifts are"} kept in History (cancelled, or completed before today).{" "}
          <button type="button" className="font-medium text-slate-900 underline" onClick={() => onChange({ ...filters, show: "history" })}>Show History</button></p>
      ) : null}
      {o ? (
        <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
          <label className="text-xs font-medium text-slate-600">Show
            <select value={filters.show} onChange={(e) => onChange({ ...filters, show: e.target.value as ShiftFilters["show"] })} className="mt-1 block min-h-11 w-full rounded-lg border border-slate-300 bg-og-card px-2 py-1 text-sm text-slate-900 md:min-h-9">
              <option value="active">Active schedule</option><option value="history">History (cancelled and completed)</option><option value="all">Everything</option>
            </select>
          </label>
          {sel("Caregiver", "caregiver", o.caregivers, [["open", "No caregiver"]])}
          {sel("Client", "client", o.clients)}
          {sel("Service", "service", o.services)}
          {sel("Status", "state", o.states)}
        </div>
      ) : null}
    </div>
  );
}

/** Who could cover this shift, from the agency's matching rule (the same one Care Requests use). The office chooses; nothing is assigned here. */
export function ReplacementSuggestions({ shift, onChoose }: { shift: Shift; onChoose: (caregiverRecordId: string) => void }) {
  const api = useAwsApi();
  const { activeOrganizationId } = useOrganization();
  const [why, setWhy] = useState<string | null>(null);
  const roster = useCaregivers();
  const q = useQuery({
    queryKey: ["shift-matches", activeOrganizationId, shift.shiftId, shift.startsAt, shift.endsAt],
    enabled: !!activeOrganizationId && !!shift.serviceId,
    queryFn: async () => (await api.post<{ matches: Matches }>("/v1/matching/candidates", { organizationId: activeOrganizationId, serviceId: shift.serviceId, clientId: shift.clientId, intervals: [{ startsAt: shift.startsAt, endsAt: shift.endsAt }] })).matches,
  });
  if (q.isLoading) return <p role="status" className="text-sm text-slate-500">Looking for caregivers who could cover this…</p>;
  if (q.isError || !q.data) return <p role="alert" className="text-sm text-slate-700" data-testid="suggestions-error">Suggestions could not be loaded. You can still choose a caregiver below.</p>;
  const eligible = eligibleReplacements(q.data, shift.caregiverRecordId);
  const shown = eligible.slice(0, 5);
  const dup = new Set((roster.data ?? []).filter((c) => c.duplicateName).map((c) => c.caregiverRecordId));
  const more = shown.map((c) => `${c.name}: ${c.assignedToClient ? "already works with this client; " : ""}${c.score.complete ? `score ${c.score.total}` : "score incomplete"}`).join(" · ");
  return (
    <div className="space-y-1 rounded-lg border border-slate-200 bg-og-card p-2" data-testid="replacement-suggestions">
      <p className="text-sm font-semibold text-slate-900">Suggested</p>
      {shown.length > 0 ? <HelpLine details={`Eligible caregivers only, in the order of the agency's matching rule (${q.data.ruleVersion}, ${q.data.ruleStatus}). ${more}`}>Best match first.</HelpLine> : null}
      {eligible.length === 0 ? <p className="text-sm text-slate-700" data-testid="no-eligible">No eligible caregiver was found for this time. The shift stays flagged until one is assigned.</p> : (
        <ul className="space-y-1">
          {shown.map((c: Candidate, n) => (
            <li key={c.caregiverRecordId} className="flex flex-wrap items-center gap-x-3 text-sm" data-testid="suggestion">
              <span className="font-og-mono text-xs text-slate-500">{n + 1}</span>
              <span className="font-semibold text-slate-900">{nameWithCode(c.name, c.caregiverCode, dup.has(c.caregiverRecordId))}</span>
              <button type="button" className="min-h-[44px] text-sm font-semibold underline md:min-h-[32px]" aria-expanded={why === c.caregiverRecordId} onClick={() => setWhy(why === c.caregiverRecordId ? null : c.caregiverRecordId)}>Why</button>
              <Button type="button" variant="secondary" className="min-h-11" aria-label={`Select ${c.name}`} onClick={() => onChoose(c.caregiverRecordId)}>Select</Button>
              {why === c.caregiverRecordId ? <ul className="basis-full list-disc pl-8 text-xs text-slate-700">{c.score.components.map((k) => <li key={k.name}>{k.name}: {k.status === "scored" ? `${k.points} of ${k.weight}` : k.status}: {k.reason}</li>)}</ul> : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export { DISPLAY_LABEL };
