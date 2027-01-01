import { useServiceDeliveryAvailable } from "./home-labels-data";
import { RecordOffice } from "./record-office";
import { TierLine } from "./queue-tier-line";
import { useHeaderOffice, useOfficeAccess } from "./office-access-data";
import { hybridClientIds } from "./visit-kind";
import { VisitKindChips } from "./visit-kind-chips";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { nameWithCode } from "./name-label";
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import { Button, Card, QuickActionMenu } from "@carelik/ui";
import { newIdempotencyKey } from "@/lib/sv-backend";
import { useOrganization } from "@/providers/organization-provider";
import { useAwsApi } from "./aws-workspace";
import { useCoverageReadiness } from "./coverage-readiness-data";
import { ShiftCleanup } from "./records-management";
import { useCaregivers } from "./care-team-admin";
import { clientName, useClients, useServices } from "./client-admin";
import { formatDuration } from "@/lib/service-verification";
import { isLongShift } from "./shift-length";
import { LongShiftNotice } from "./long-shift-notice";
import { agencyDateOffset, useAgencyClock } from "./agency-clock";
import { RecurringSeriesForm, RejectedDates, RescheduleForm, SeriesList } from "./recurring-schedule";
import { SeriesDecisions } from "./series-decisions";
import { PickupRequestsPanel } from "./pickup-requests";
import { ReconcileShiftsPanel } from "./reconcile-shifts";
import { useShiftsToReconcile } from "./reconcile-data";
import { Hint } from "./hint";
import { useIsNarrow } from "@/lib/use-is-narrow";
import type { RejectedDate } from "./recurring-format";
import { AssignmentChecks } from "./readiness/assignment-checks";
import { OverrideBadge } from "./readiness/override-badge";
import { useSigninOverrides } from "./readiness/readiness-data";
import { ShiftAuthorizationContext } from "./shift-authorization-context";
import { HourLimitsPanel, MakeupForm } from "./scheduling-extras";
import { useClientAuthorizations } from "./client-admin";
import { useAssignments } from "./assignments-data";
import { ClientCalendarHours } from "./client-calendar-hours";
import { isSwitchedOff } from "./home-labels-data";
import { ACTIVE_FILTERS, applyFilters, DISPLAY_BADGE, DISPLAY_LABEL, hasFilters, isHistoryShift, isMonthly, monthTotals, stateOfShift, stepAnchor, viewRange, type CalendarView, type ShiftFilters } from "./schedule-model";
import { FilterBar, MonthGrid, ReplacementSuggestions, ViewTabs } from "./schedule-views";
import { Drawer } from "./ui/drawer";
import { ShiftSwapForm } from "./shift-swap";
import { useShiftSwapAvailable } from "./shift-swap-data";
import { AdjustedTimesChip } from "./visit-adjustments";
import { AdjustmentsProvider, useAdjustedVisit, useVisitAdjustments } from "./visit-adjustments-data";
import { InfoTip } from "./ui/info-tip";
import { SortButton, SortTh } from "./ui/sort-th";
import { useSortedRows } from "./ui/table-sort";
import { CaregiverPicker } from "./caregiver-picker";
import { CaregiverMarker } from "./office-assignments";
import { ScheduleColorLegend, ScheduleColorPicker, ScheduleColorProvider, ShiftColorMark } from "./schedule-color";
import { useNotificationCenter } from "./notification-center-data";
import { refreshAfterShiftChange } from "./shift-refresh";
import { type CoverShiftSummary } from "./cover-shift-status";
import { schedulingRefusal } from "./scheduling-refusal";
import { useCgT } from "./cg-shell-i18n";
import { localizedFailure } from "@/lib/localized-failure";
import { caregiverClientLabel, sharedNames } from "@/lib/caregiver-client-label";
import { HelpLine } from "./ui/help-line";

/**
 * Schedule (0026): staff-scheduled shifts, call-outs, replacements and
 * coverage history; caregivers' own upcoming shifts. Every rule (agency,
 * permission, authorization time, overlaps, who may call out) is enforced
 * again by the server; these screens only make it clear.
 */
type CoverageState = "covered" | "needs_coverage" | "completed" | "cancelled" | "no_show";
export interface Shift {
  shiftId: string;
  startsAt: string;
  endsAt: string;
  localDate: string;
  coverageState: CoverageState;
  clientId: string;
  clientCode: string;
  clientName: string | null;
  serviceId?: string | null;
  serviceName: string | null;
  serviceCode: string | null;
  caregiverRecordId: string | null;
  caregiverCode: string | null;
  caregiverName: string | null;
  /** Server flags: another client / caregiver in this agency has the same name. */
  duplicateName?: boolean;
  caregiverDuplicateName?: boolean;
  hasSignIn: boolean;
  reservedMinutes: number | null;
  fromCareRequest: boolean;
  hasVisit: boolean;
  lastCalloutReason: string | null;
  /** 0034: the weekly series this occurrence belongs to, if any. */
  seriesId?: string | null;
  /** 0047: assigned under a one-shift Administrator availability override (the original result was No Match). */
  availabilityOverride?: boolean;
  availabilityOverrideReason?: string | null;
  /** 0053: the missed shift this one makes up for. */
  makeupForShiftId?: string | null;
  /** 0075: what happened to the shift (verification pending, partial, missed, not delivered ...), decided once by the database. */
  displayState?: string | null;
  visitStatus?: string | null;
  visitWorkedMinutes?: number | null;
  scheduledMinutes?: number | null;
  reconciliationOutcome?: string | null;
}
interface CoverageEvent { eventType: "called_out" | "reassigned"; createdAt: string; reason: string | null; originalCaregiverName: string | null; replacementCaregiverName: string | null; recordedBy: string }
interface MyShift { clientName?: string | null; shiftId: string; startsAt: string; endsAt: string; clientCode: string; serviceName: string | null; coverageState: string; canCallOut: boolean }

const STATE_LABEL: Record<CoverageState, string> = { covered: "Scheduled", needs_coverage: "Needs coverage", completed: "Completed", cancelled: "Cancelled", no_show: "No-show" };
const STATE_BADGE: Record<CoverageState, string> = {
  covered: "bg-emerald-100 text-emerald-900", needs_coverage: "bg-red-100 text-red-900 font-bold",
  completed: "bg-slate-200 text-slate-800", cancelled: "bg-slate-200 text-slate-700", no_show: "bg-amber-100 text-amber-900",
};
const inputClass = "mt-1 block w-full rounded-lg border border-slate-200 px-3 py-2 text-base";
const message = schedulingRefusal;

const hours = (minutes: number) => `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ""}`;

function useRefreshSchedule() {
  const queryClient = useQueryClient();
  return () => refreshAfterShiftChange(queryClient);
}

function AddShiftForm({ onDone, initialClientId = "" }: { onDone: (text: string) => void; initialClientId?: string }) {
  const api = useAwsApi();
  const refresh = useRefreshSchedule();
  const { today } = useAgencyClock();
  const { activeOrganizationId } = useOrganization();
  const clients = useClients();
  const services = useServices();
  const caregivers = useCaregivers();
  const [form, setForm] = useState({ clientId: initialClientId, serviceId: "", caregiverRecordId: "", date: today, startTime: "09:00", endTime: "12:00" });
  const [prefilled, setPrefilled] = useState<string[]>([]);
  // Once the person has chosen a caregiver (or chosen "Open shift"), the record is never allowed to choose again for that client.
  const [caregiverChosen, setCaregiverChosen] = useState(false);
  const auths = useClientAuthorizations(form.clientId || undefined);
  const assigned = useAssignments({ clientId: form.clientId || undefined });
  // Prefill from the client's record (B3-R3): the services the client is authorized for, the one service when there is only one, and the caregiver when exactly one is assigned to it.
  const authorizedServices = useMemo(() => [...new Set((auths.data ?? []).filter((a) => a.isCurrent && a.periodEnd >= today).map((a) => a.serviceId))], [auths.data, today]);
  useEffect(() => {
    if (!form.clientId) return;
    const filled: string[] = [];
    let serviceId = form.serviceId, caregiverRecordId = form.caregiverRecordId;
    if (!serviceId && authorizedServices.length === 1) { serviceId = authorizedServices[0]!; filled.push("service"); }
    const candidates = [...new Set((assigned.data ?? []).filter((a) => a.state === "current" && a.caregiverRecordId && (!serviceId || a.serviceId === serviceId)).map((a) => a.caregiverRecordId!))];
    if (serviceId && !caregiverChosen && !caregiverRecordId && candidates.length === 1) { caregiverRecordId = candidates[0]!; filled.push("caregiver"); }
    if (filled.length === 0) return;
    setForm((f) => ({ ...f, serviceId: f.serviceId || serviceId, caregiverRecordId: f.caregiverRecordId || caregiverRecordId }));
    setPrefilled((p) => [...new Set([...p, ...filled])]);
  }, [form.clientId, form.serviceId, form.caregiverRecordId, caregiverChosen, authorizedServices, assigned.data]);
  const [state, setState] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const [ready, setReady] = useState<boolean | null>(null);
  const key = useRef(newIdempotencyKey());
  // An end time at or before the start means the NEXT day, so a typo (3:00 AM for 3:00 PM) silently becomes a 22-hour shift that reserves 22 hours of authorization. A shift longer than 12 hours is shown with its length and needs one explicit confirmation.
  const [longConfirmed, setLongConfirmed] = useState(false);
  const isLong = isLongShift(form.startTime, form.endTime);
  const set = (k: keyof typeof form, v: string) => { setForm((f) => ({ ...f, [k]: v })); key.current = newIdempotencyKey(); if (k === "startTime" || k === "endTime") setLongConfirmed(false); };
  const chosenClient = clients.data?.find((c) => c.clientId === form.clientId);
  // A refusal for lack of authorized time is the outcome of the whole form, not an extra error beside the caregiver checks.
  const authRefusal = state.error && /not enough authorized time/i.test(state.error) ? state.error : null;
  const refusal = authRefusal ? <>Not scheduled: not enough authorized time this month. Shorten the shift or ask for an authorization change.<span className="mt-0.5 block text-xs font-normal text-red-900">{authRefusal}</span></> : undefined;
  async function submit(asOpen = false) {
    if (!form.clientId) return setState({ busy: false, error: "Client missing. Choose the client." });
    if (!form.serviceId) return setState({ busy: false, error: "Service missing. Choose the service." });
    if (!form.date || !form.startTime || !form.endTime) return setState({ busy: false, error: "Time missing. Enter the date, start and end time." });
    if (isLong && !longConfirmed) return setState({ busy: false, error: "This shift is longer than 12 hours. Check the times, then confirm it is correct." });
    setState({ busy: true, error: null });
    try {
      const r = await api.post<{ shift: { reservedMinutes: number; remainingMinutes: number | string } }>("/v1/shifts", {
        organizationId: activeOrganizationId, clientId: form.clientId, serviceId: form.serviceId, date: form.date,
        startTime: form.startTime, endTime: form.endTime, caregiverRecordId: asOpen ? null : form.caregiverRecordId || null,
        ...(isLong && longConfirmed ? { confirmLongShift: true } : {}),
      }, { idempotencyKey: asOpen ? newIdempotencyKey() : key.current });
      key.current = newIdempotencyKey();
      await refresh();
      setState({ busy: false, error: null });
      onDone(`Shift scheduled${form.caregiverRecordId && !asOpen ? "" : " as OPEN (no caregiver yet)"}. ${hours(r.shift.reservedMinutes)} reserved; ${hours(Number(r.shift.remainingMinutes))} of authorized time left this month.`);
    } catch (cause) {
      setState({ busy: false, error: message(cause, "The shift was not scheduled. Check the details and try again.") });
    }
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); void submit(); }} className="mt-3 grid gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 sm:grid-cols-2 [&:has([data-testid=owner-override])_button[type=submit]]:hidden">
      <div className="sm:col-span-2">
        <label htmlFor="sh-client" className="block text-sm font-medium text-slate-700">Client</label>
        <select id="sh-client" value={form.clientId} onChange={(e) => { setCaregiverChosen(false); set("clientId", e.target.value); }} className={inputClass}>
          <option value="">Choose a client</option>
          {(clients.data ?? []).filter((c) => c.status === "active").map((c) => <option key={c.clientId} value={c.clientId}>{nameWithCode(clientName(c), c.clientCode, c.duplicateName)}</option>)}
        </select>
      </div>
      <div>
        <label htmlFor="sh-service" className="block text-sm font-medium text-slate-700">Service</label>
        <select id="sh-service" value={form.serviceId} onChange={(e) => set("serviceId", e.target.value)} className={inputClass}>
          <option value="">Choose a service</option>
          {(services.data ?? []).filter((s) => s.isActive && (authorizedServices.length === 0 || authorizedServices.includes(s.serviceId))).map((s) => <option key={s.serviceId} value={s.serviceId}>{s.name} ({s.code})</option>)}
        </select>
      </div>
      <div>
        <CaregiverPicker id="sh-caregiver" label="Caregiver (optional)" className={inputClass} value={form.caregiverRecordId} placeholder="Open shift — fill later"
          onChange={(v) => { setCaregiverChosen(true); set("caregiverRecordId", v); }} caregivers={(caregivers.data ?? []).filter((c) => c.status === "ready" || c.status === "active")}
          suffix={(c) => (c.hasSignIn ? "" : " — no sign-in yet")} />
      </div>
      <div className="sm:col-span-2 grid grid-cols-3 gap-2">
        <div><label htmlFor="sh-date" className="block text-sm font-medium text-slate-700">Date</label><input id="sh-date" type="date" value={form.date} min={today} onChange={(e) => set("date", e.target.value)} className={inputClass} /></div>
        <div><label htmlFor="sh-start" className="block text-sm font-medium text-slate-700">Start time</label><input id="sh-start" type="time" value={form.startTime} onChange={(e) => set("startTime", e.target.value)} className={inputClass} /></div>
        <div><label htmlFor="sh-end" className="block text-sm font-medium text-slate-700">End time</label><input id="sh-end" type="time" value={form.endTime} onChange={(e) => set("endTime", e.target.value)} className={inputClass} /></div>
      </div>
      <LongShiftNotice startTime={form.startTime} endTime={form.endTime} confirmed={longConfirmed} onChange={setLongConfirmed} className="sm:col-span-2" />
      {form.clientId && form.serviceId ? <div className="sm:col-span-2"><ShiftAuthorizationContext clientId={form.clientId} serviceId={form.serviceId} date={form.date} /></div> : null}
      {form.caregiverRecordId && form.serviceId ? (
        <div className="sm:col-span-2">
          <AssignmentChecks onReady={setReady} outcome={refusal} note="Authorized time is confirmed when you schedule." input={{ caregiverRecordId: form.caregiverRecordId, serviceId: form.serviceId, ...(form.clientId ? { clientId: form.clientId } : {}), date: form.date, startTime: form.startTime, endTime: form.endTime }}
            override={{ clientName: chosenClient ? nameWithCode(clientName(chosenClient), chosenClient.clientCode, chosenClient.duplicateName) : undefined, confirmLongShift: isLong && longConfirmed, disabled: isLong && !longConfirmed, onChooseAnother: () => { setCaregiverChosen(true); set("caregiverRecordId", ""); document.getElementById("sh-caregiver")?.focus(); }, onSaved: async (s) => { await refresh(); setState({ busy: false, error: null }); onDone(`Shift scheduled with your override. ${hours(s.reservedMinutes ?? 0)} reserved; ${hours(Number(s.remainingMinutes ?? 0))} of authorized time left this month.`); } }} />
        </div>
      ) : (
        <>
          {refusal ? <div role="alert" data-testid="assignment-outcome" className="text-sm font-semibold text-red-800 sm:col-span-2">{refusal}</div> : <div className="sm:col-span-2"><div className="flex items-center gap-1.5 text-xs font-semibold text-og-sub"><span>Authorized time</span><InfoTip>Authorized time is confirmed when you schedule.</InfoTip></div></div>}
        </>
      )}
      {prefilled.length > 0 ? <p data-testid="prefill-note" className="text-xs text-slate-700 sm:col-span-2">Filled in from the client&apos;s record: {prefilled.join(" and ")}. Change anything you need to.</p> : null}
      <HelpLine label="Time zone" details={"An end time earlier than the start means the next day. The hours are reserved against the client's current authorization and refused if not enough time is left this month."}>Times are the agency&apos;s local time.</HelpLine>
      {state.error && !authRefusal ? <p role="alert" className="text-sm text-red-700 sm:col-span-2">{state.error}</p> : null}
      <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
        <Button type="submit" className="min-h-11" disabled={state.busy || (isLong && !longConfirmed) || (!!form.caregiverRecordId && ready === false)}>{state.busy ? "Scheduling…" : "Schedule shift"}</Button>
        {form.caregiverRecordId && (ready === false || (state.error && !authRefusal)) ? (
          <Button type="button" variant="secondary" className="min-h-11" disabled={state.busy || (isLong && !longConfirmed)} onClick={() => void submit(true)} data-testid="save-open">Save as an open shift (no caregiver) instead</Button>
        ) : null}
      </div>
    </form>
  );
}

type Action = "callout" | "assign" | "cancel" | "history" | "reschedule" | "makeup" | "swap" | null;

function ShiftActions({ s, action, onClose, onDone }: { s: Shift; action: Exclude<Action, null | "reschedule" | "makeup" | "swap">; onClose: () => void; onDone: (text: string) => void }) {
  const api = useAwsApi();
  const refresh = useRefreshSchedule();
  const { activeOrganizationId, hasPermission } = useOrganization();
  const caregivers = useCaregivers();
  const [reason, setReason] = useState("");
  const [pick, setPick] = useState("");
  const [ready, setReady] = useState<boolean | null>(null);
  const [state, setState] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const key = useRef(newIdempotencyKey());
  const history = useQuery({
    queryKey: ["aws-shifts", "coverage", s.shiftId],
    queryFn: async () => (await api.get<{ events: CoverageEvent[] }>(`/v1/shifts/${encodeURIComponent(s.shiftId)}/coverage`, { organizationId: activeOrganizationId })).events,
    enabled: action === "history",
  });
  const { when } = useAgencyClock();
  const id = `${action}-${s.shiftId.slice(0, 8)}`;
  const covered = s.coverageState === "covered";
  async function submit() {
    if ((action === "callout" || action === "cancel" || (action === "assign" && covered)) && reason.trim().length < 3) return setState({ busy: false, error: "Reason missing. Give a reason." });
    if (action === "assign" && !pick) return setState({ busy: false, error: "Caregiver missing. Choose the caregiver." });
    setState({ busy: true, error: null });
    try {
      const path = `/v1/shifts/${encodeURIComponent(s.shiftId)}/${action === "assign" ? "caregiver" : action}`;
      const payload = action === "assign"
        ? { organizationId: activeOrganizationId, caregiverRecordId: pick, reason: reason.trim() || null }
        : { organizationId: activeOrganizationId, reason: reason.trim() };
      const r = await api.post<{ releasedMinutes?: number }>(path, payload, { idempotencyKey: key.current });
      key.current = newIdempotencyKey();
      await refresh();
      onDone(action === "callout" ? "Call-out recorded. The shift now needs coverage; its hours stay reserved."
        : action === "assign" ? "Caregiver assigned. The shift is covered."
        : `Shift cancelled. ${hours(r.releasedMinutes ?? 0)} returned to the authorization.`);
    } catch (cause) {
      setState({ busy: false, error: message(cause, "Not saved. Check the details and try again.") });
    }
  }
  if (action === "history") {
    return (
      <div className="mt-2 rounded-lg bg-slate-50 p-2 text-sm text-slate-800">
        {history.isLoading ? <p className="text-slate-500">Loading…</p> : null}
        {history.isError ? <p role="alert" className="text-red-700">{(history.error as Error).message}</p> : null}
        {history.data && history.data.length === 0 ? <p className="text-slate-600">No call-outs or replacements.</p> : null}
        <ul className="space-y-1">
          {(history.data ?? []).map((e, i) => (
            <li key={i}>{when(e.createdAt)}: {e.eventType === "called_out"
              ? `${e.originalCaregiverName ?? "Caregiver"} called out (${e.recordedBy})${e.reason ? ` — ${e.reason}` : ""}`
              : `${e.replacementCaregiverName ?? "Caregiver"} assigned${e.originalCaregiverName ? ` in place of ${e.originalCaregiverName}` : ""}${e.reason ? ` — ${e.reason}` : ""}`}</li>
          ))}
        </ul>
        <button type="button" className="mt-1 text-sm underline" onClick={onClose}>Close</button>
      </div>
    );
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); void submit(); }} className="mt-2 grid gap-2 rounded-lg bg-slate-50 p-2 sm:grid-cols-2 [&:has([data-testid=owner-override])_button[type=submit]]:hidden">
      {action === "assign" && s.serviceId && (hasPermission("matching.read") || hasPermission("shifts.manage")) ? (
        <div className="sm:col-span-2"><ReplacementSuggestions shift={s} onChoose={(rec) => { setPick(rec); key.current = newIdempotencyKey(); }} /></div>
      ) : null}
      {action === "assign" && s.serviceId ? <div className="sm:col-span-2"><ShiftAuthorizationContext clientId={s.clientId} serviceId={s.serviceId} date={s.localDate} /></div> : null}
      {action === "assign" ? (
        <div className="sm:col-span-2">
          <CaregiverPicker id={`${id}-cg`} label="Caregiver" labelClassName="block text-xs font-medium text-slate-600" className={inputClass} value={pick} placeholder="Choose a caregiver"
            onChange={(v) => { setPick(v); key.current = newIdempotencyKey(); }}
            caregivers={(caregivers.data ?? []).filter((c) => (c.status === "ready" || c.status === "active") && c.caregiverRecordId !== s.caregiverRecordId)} />
        </div>
      ) : null}
      {action === "assign" && pick && s.serviceId ? (
        <div className="sm:col-span-2">
          <AssignmentChecks onReady={setReady} input={{ caregiverRecordId: pick, serviceId: s.serviceId, clientId: s.clientId, startsAt: s.startsAt, endsAt: s.endsAt, context: "reschedule", excludeShiftId: s.shiftId }}
            override={{ clientName: s.clientName ? nameWithCode(s.clientName, s.clientCode, s.duplicateName) : undefined, changeReason: reason, onChooseAnother: () => { setPick(""); key.current = newIdempotencyKey(); document.getElementById(`${id}-cg`)?.focus(); }, onSaved: async () => { await refresh(); onDone("Caregiver assigned with your override."); } }} />
        </div>
      ) : null}
      {action !== "assign" || covered ? (
        <div className="sm:col-span-2">
          <label htmlFor={`${id}-reason`} className="block text-xs font-medium text-slate-600">{action === "callout" ? "Reason for the call-out" : action === "cancel" ? "Reason for cancelling" : "Reason for changing the caregiver"}</label>
          <input id={`${id}-reason`} value={reason} maxLength={500} onChange={(e) => { setReason(e.target.value); key.current = newIdempotencyKey(); }} className={inputClass} />
        </div>
      ) : null}
      {state.error ? <p role="alert" className="text-sm text-red-700 sm:col-span-2">{state.error}</p> : null}
      <div className="flex gap-2 sm:col-span-2">
        <Button type="submit" className="min-h-11" variant={action === "cancel" ? "secondary" : "primary"} disabled={state.busy || (action === "assign" && !!pick && ready === false)}>
          {action === "callout" ? "Record call-out" : action === "cancel" ? "Cancel shift" : "Assign"}
        </Button>
        <button type="button" className="text-sm underline" onClick={onClose}>Close</button>
      </div>
    </form>
  );
}

type MenuItem = { label: string; action: Exclude<Action, null>; danger?: boolean };
const COLS = 6;

/** One shift: desktop = a row of a compact table, phone = a compact row that opens. One primary action inline; the rest are in "More actions". */
const ACTION_TITLE: Record<Exclude<Action, null>, string> = {
  assign: "Assign caregiver", callout: "Record call-out", cancel: "Cancel shift", reschedule: "Change time", makeup: "Schedule make-up", history: "Shift history", swap: "Swap caregivers",
};

function ShiftRow({ s, canManage, onDone, highlight = false, autoAssign = false, withDate = true, hybrid = false }: { s: Shift; canManage: boolean; onDone: (text: string) => void; highlight?: boolean; autoAssign?: boolean; withDate?: boolean; hybrid?: boolean }) {
  const [action, setAction] = useState<Action>(null);
  const api = useAwsApi();
  const { activeOrganizationId } = useOrganization();
  const refreshSchedule = useRefreshSchedule();
  const swapAvailable = useShiftSwapAvailable(canManage);   // the action appears only where the shiftSwap switch is on
  const notifyAvailable = useNotificationCenter(canManage).available;   // the action appears only where the notifications switch is on
  const [notifying, setNotifying] = useState(false);
  const overrides = useSigninOverrides(canManage);
  const viaOverride = !s.hasSignIn && !!s.caregiverRecordId && (overrides.data ?? []).some((o) => o.caregiverRecordId === s.caregiverRecordId);
  const [expanded, setExpanded] = useState(stateOfShift(s) === "needs_coverage" || highlight);
  const narrow = useIsNarrow();
  const rowRef = useRef<HTMLElement>(null);
  useEffect(() => { if (highlight) rowRef.current?.scrollIntoView?.({ block: "center" }); }, [highlight]);
  const { time, when } = useAgencyClock();
  const open = s.coverageState === "covered" || s.coverageState === "needs_coverage";
  const editable = canManage && open && !s.fromCareRequest && !s.hasVisit && new Date(s.endsAt).getTime() > Date.now();
  async function copyCoverageText() {
    const link = new URL("/my-shifts", window.location.origin).href;
    const text = `Cover shift: ${when(s.startsAt)} to ${when(s.endsAt)}. Request in Ogevia: ${link}. Office approval required.`;
    try {
      await navigator.clipboard.writeText(text);
      onDone("Shift text copied. Paste it into a message to an eligible caregiver.");
    } catch {
      onDone("Could not copy the shift text. Check your browser's clipboard permissions and try again.");
    }
  }
  const calledOut = s.coverageState === "needs_coverage" && !!s.caregiverRecordId;
  const future = new Date(s.startsAt).getTime() > Date.now();
  useEffect(() => { if (highlight && autoAssign && editable) setAction((a) => a ?? "assign"); }, [highlight, autoAssign, editable]);
  const primary: MenuItem | null = editable ? (s.coverageState === "needs_coverage" ? { label: "Assign", action: "assign" } : { label: "Record call-out", action: "callout" }) : null;
  const items: MenuItem[] = [
    ...(editable && s.coverageState === "covered" ? [{ label: "Change caregiver", action: "assign" as const }] : []),
    ...(editable && swapAvailable ? [{ label: "Swap caregivers", action: "swap" as const }] : []),
    ...(editable ? [{ label: s.seriesId ? "Change this date only" : "Change time", action: "reschedule" as const }] : []),
    ...(editable ? [{ label: s.seriesId ? "Cancel this date" : "Cancel shift", action: "cancel" as const, danger: true }] : []),
    ...(canManage && !s.makeupForShiftId && (s.coverageState === "cancelled" || s.coverageState === "completed") ? [{ label: "Schedule make-up", action: "makeup" as const }] : []),
    { label: "History", action: "history" },
  ];
  const canNotify = notifyAvailable && editable && s.coverageState === "needs_coverage" && future;
  type AlertResult = { state: string; notified?: number; alreadyNotified?: number; subject?: string; office?: string; clientId?: string; missing?: string[]; offices?: Array<{ officeId: string; name: string }> };
  const [alertBlock, setAlertBlock] = useState<AlertResult | null>(null);
  const [alertOffice, setAlertOffice] = useState("");
  async function notifyCaregivers(officeId?: string) {
    setNotifying(true);
    try {
      const r = await api.post<{ result: AlertResult }>(`/v1/shifts/${s.shiftId}/notify-cover`, { organizationId: activeOrganizationId, ...(officeId ? { officeId } : {}) }, { idempotencyKey: newIdempotencyKey() });
      const x = r.result;
      // Two states need a person: choose the coordinating office (several offices, none assigned to the shift) or complete the client's service address (city and ZIP).
      if (x.state === "office_required" || x.state === "address_incomplete") { setAlertBlock(x); setAlertOffice(""); return; }
      setAlertBlock(null);
      onDone(x.state === "disabled" ? "Open-shift alerts are off. The agency Administrator can turn them on in Notifications."
        : x.state === "not_needed" ? "This shift does not need cover any more, so nobody was notified."
        : x.state === "office_audience_off" ? `Alerts are turned off for ${x.office ?? "this office"} (Notifications settings), so nobody was notified.`
        : (x.notified ?? 0) > 0 ? `${x.notified} caregiver${x.notified === 1 ? " was" : "s were"} notified: ${x.subject ?? ""}`
        : (x.alreadyNotified ?? 0) > 0 ? "Eligible caregivers were already notified about this shift." : "No eligible caregiver to notify for this shift.");
    } catch (cause) { onDone(cause instanceof Error ? cause.message : "Could not notify caregivers. Nothing was sent."); }
    finally { setNotifying(false); }
  }
  const pick = (a: Exclude<Action, null>) => setAction(action === a && (a === "history" || a === "makeup") ? null : a);
  const stateKey = stateOfShift(s);
  const adjusted = useAdjustedVisit(s.clientId, s.startsAt);
  const chip = <><span data-testid="shift-state" className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs ${DISPLAY_BADGE[stateKey] ?? STATE_BADGE[s.coverageState]}`}>{DISPLAY_LABEL[stateKey] ?? STATE_LABEL[s.coverageState]}</span>{adjusted ? <AdjustedTimesChip visitId={adjusted.visitId} /> : null}</>;
  const clientText = nameWithCode(s.clientName, s.clientCode, s.duplicateName);
  const clientCell = <td className="py-1 px-2">{withDate ? <ShiftColorMark shift={s} /> : null}<Link className="underline [@media(pointer:coarse)]:inline-flex [@media(pointer:coarse)]:min-h-[44px] [@media(pointer:coarse)]:items-center" to={`/clients/${s.clientId}`}>{clientText}</Link><RecordOffice clientId={s.clientId} /></td>;
  const timeCell = <td className="whitespace-nowrap py-1 px-2 font-semibold text-slate-950">{withDate ? null : <ShiftColorMark shift={s} />}{withDate ? when(s.startsAt) : time(s.startsAt)}–{time(s.endsAt)}</td>;
  const shiftLabel = `${clientText}, ${when(s.startsAt)}`;
  const who = s.caregiverRecordId
    ? <>{calledOut ? "Called out: " : ""}<CaregiverMarker caregiverRecordId={s.caregiverRecordId} /><Link className="underline" to={`/care-team/${s.caregiverRecordId}`}>{nameWithCode(s.caregiverName, s.caregiverCode, s.caregiverDuplicateName)}</Link>{!s.hasSignIn ? " — no sign-in yet" : ""}{viaOverride ? <> <OverrideBadge /></> : null}{!s.hasSignIn && stateOfShift(s) !== "completed" ? <span className="block text-xs text-amber-900" data-testid="cannot-verify">Cannot verify a visit in Ogevia until they sign in.</span> : null}</>
    : <span className="text-slate-600" aria-label="No caregiver">—</span>;
  const rowActions = (
    <div className="flex items-center justify-end gap-1">
      {primary && !action ? <Button type="button" size="sm" variant={primary.action === "assign" ? "primary" : "secondary"} className="min-h-11 whitespace-nowrap md:min-h-7 md:py-0" {...(primary.action === "assign" ? { "aria-label": `Assign caregiver to shift for ${shiftLabel}` } : {})} onClick={() => pick(primary.action)}>{primary.label}</Button> : null}
      {items.length === 1 && !primary ? <button type="button" className="inline-flex min-h-11 items-center px-2 text-sm font-medium text-og-link underline underline-offset-2 md:min-h-8" onClick={() => pick(items[0]!.action)}>{items[0]!.label}</button> : (
        <QuickActionMenu label="More actions" className="[&>button]:min-h-11 [&>button]:min-w-11 md:[&>button]:min-h-7 md:[&>button]:min-w-7">
          {canNotify ? <button type="button" disabled={notifying} className="block min-h-11 w-full px-3 text-left text-slate-900 hover:bg-slate-50 md:min-h-10" onClick={() => void notifyCaregivers()}>Send open-shift alert</button> : null}
          {editable && future && s.coverageState === "needs_coverage" ? (
            <button type="button" className="block min-h-11 w-full px-3 text-left text-slate-900 hover:bg-slate-50 md:min-h-10" onClick={() => void copyCoverageText()}>Copy cover-shift text</button>
          ) : null}
          {items.map((i) => <button key={i.action} type="button" className={`block min-h-11 w-full px-3 text-left hover:bg-slate-50 md:min-h-10 ${i.danger ? "text-red-800" : "text-slate-900"}`} onClick={() => pick(i.action)}>{i.label}</button>)}
        </QuickActionMenu>
      )}
    </div>
  );
  const notes = (
    <>

      {s.availabilityOverride ? <p className="font-medium text-amber-900">Assigned with Admin override (availability was No Match){s.availabilityOverrideReason ? `: ${s.availabilityOverrideReason}` : ""}</p> : null}
      {s.makeupForShiftId ? <p className="font-medium text-violet-900">Make-up visit for missed time</p> : null}
      {s.seriesId ? <div className="flex items-center gap-1.5 text-xs font-semibold text-og-sub"><span>Recurring shift</span><InfoTip label="Help">Repeats on a schedule. Changes here affect this date only; change the series under Recurring shifts.</InfoTip></div> : null}
      {s.fromCareRequest ? <HelpLine label="From a Care Request">From a Care Request; manage it on the <Link className="underline" to="/schedule/shift-requests">Care Requests</Link> page.</HelpLine> : null}
    </>
  );
  const hasNotes = !!s.availabilityOverride || !!s.makeupForShiftId || !!s.seriesId || s.fromCareRequest;
  const forms = action === "reschedule" ? (
    <RescheduleForm shiftId={s.shiftId} localDate={s.localDate} startsAt={s.startsAt} endsAt={s.endsAt} caregiverRecordId={s.caregiverRecordId ?? null} serviceId={s.serviceId ?? null} clientId={s.clientId} clientLabel={s.clientName ? clientText : undefined} onClose={() => setAction(null)} onDone={(t) => { setAction(null); onDone(t); }} />
  ) : action === "makeup" ? (
    <MakeupForm shiftId={s.shiftId} caregiverRecordId={s.caregiverRecordId} defaultDate={s.localDate} onClose={() => setAction(null)} onDone={(t) => { setAction(null); onDone(t); }} />
  ) : action === "swap" ? (
    <ShiftSwapForm first={s} onClose={() => setAction(null)} onDone={async (t) => { await refreshSchedule(); setAction(null); onDone(t); }} />
  ) : action ? <ShiftActions s={s} action={action} onClose={() => setAction(null)} onDone={(t) => { setAction(null); onDone(t); }} /> : null;
  const tone = highlight ? "bg-sky-50 outline outline-2 outline-slate-900" : "";
  // The shift's change forms open in the side drawer (full screen on a phone) so the list does not move under the person's hands.
  const alertDrawer = (
    <Drawer open={alertBlock !== null} title="Open-shift alert" help="Alert options for this shift." onClose={() => setAlertBlock(null)}>
      {alertBlock?.state === "office_required" ? (
        <div className="space-y-3 text-sm" data-testid="alert-office">
          <p className="flex items-center gap-1.5 font-semibold">Choose the coordinating office<InfoTip label="About the coordinating office">This agency has more than one office and this shift has none assigned. The alert goes to the chosen office's audience and names it.</InfoTip></p>
          {(alertBlock.offices ?? []).length === 0 ? <p role="alert" className="text-red-700">There is no active office. Add one in Settings → Offices first.</p> : (
            <label className="block font-semibold">Coordinating office
              <select className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-base" value={alertOffice} onChange={(e) => setAlertOffice(e.target.value)} data-testid="alert-office-select">
                <option value="">Choose an office</option>{(alertBlock.offices ?? []).map((o) => <option key={o.officeId} value={o.officeId}>{o.name}</option>)}
              </select>
            </label>)}
          <Button type="button" disabled={!alertOffice || notifying} onClick={() => void notifyCaregivers(alertOffice)}>{notifying ? "Sending…" : "Send the alert"}</Button>
        </div>
      ) : alertBlock?.state === "address_incomplete" ? (
        <div className="space-y-3 text-sm" data-testid="alert-address">
          <p role="alert" className="text-red-800">Alert not sent: service address is missing the {(alertBlock.missing ?? []).map((m) => (m === "zip" ? "ZIP code" : m)).join(" and ")} <InfoTip label="About this warning">The alert is not sent until the service address is complete: caregivers are told the service city, never the office's.</InfoTip></p>
          <Link className="inline-flex min-h-[44px] items-center font-semibold underline" to={`/clients/${alertBlock.clientId}?edit=location#service-location`} onClick={() => setAlertBlock(null)}>Open the client record to complete it</Link>
        </div>
      ) : null}
    </Drawer>
  );
  const formsDrawer = (
    <Drawer open={action !== null && forms !== null} title={action ? `${ACTION_TITLE[action]}: ${shiftLabel}` : "Shift"} help="The shift's details and the actions available on it." onClose={() => setAction(null)}>
      {/* The override box carries its own summary (mockup C4), so this one steps aside while it is up. */}
      <div className="[&:has([data-testid=owner-override])>dl]:hidden">
      <dl data-testid="shift-drawer-summary" className="mb-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
        <dt className="text-slate-600">Client</dt><dd className="font-medium text-slate-950">{clientText}</dd>
        <dt className="text-slate-600">When</dt><dd>{when(s.startsAt)}, {time(s.startsAt)}–{time(s.endsAt)}</dd>
        <dt className="text-slate-600">Service</dt><dd>{s.serviceName ?? "Service"}</dd>
        <dt className="text-slate-600">Caregiver</dt><dd><CaregiverMarker caregiverRecordId={s.caregiverRecordId} />{s.caregiverRecordId ? nameWithCode(s.caregiverName, s.caregiverCode, s.caregiverDuplicateName) : "No caregiver yet"}</dd>
        <dt className="text-slate-600">Status</dt><dd>{DISPLAY_LABEL[stateKey] ?? STATE_LABEL[s.coverageState]}</dd>
      </dl>
      {forms}
      </div>
    </Drawer>
  );

  if (narrow) {
    return (
      <li ref={rowRef as RefObject<HTMLLIElement>} id={`shift-${s.shiftId}`} data-highlight={highlight ? "true" : undefined} className={`rounded-lg border bg-og-card ${tone} ${stateOfShift(s) === "needs_coverage" ? "border-red-300" : "border-slate-200"}`}>
        <details open={expanded || action !== null} onToggle={(e) => setExpanded(e.currentTarget.open)}>
          <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2 px-3 py-1">
            <span className="min-w-0 text-sm"><ShiftColorMark shift={s} /><span className="font-semibold text-slate-950">{withDate ? clientText : time(s.startsAt)}</span> · {withDate ? when(s.startsAt) : clientText}</span>
            {chip}
          </summary>
          <div className="space-y-1 px-3 pb-3 text-sm text-slate-800">
            <p>{time(s.startsAt)}–{time(s.endsAt)} · <Link className="inline-flex min-h-6 items-center underline [@media(pointer:coarse)]:min-h-[44px]" to={`/clients/${s.clientId}`}>Open client<span className="sr-only"> {clientText}</span></Link></p>
            <RecordOffice clientId={s.clientId} />
            <p>{s.serviceName ?? "Service"} · {who}</p>
            <p><VisitKindChips shift={s} hybrid={hybrid} /></p>
            {calledOut ? <p><strong>Call-out reason:</strong> {s.lastCalloutReason ?? "Not recorded"}</p> : null}
            {hasNotes ? <div className="space-y-0.5 text-xs">{notes}</div> : null}
            {rowActions}
          </div>
        </details>
        {formsDrawer}
        {alertDrawer}
      </li>
    );
  }
  return (
    <tbody ref={rowRef as RefObject<HTMLTableSectionElement>} id={`shift-${s.shiftId}`} data-highlight={highlight ? "true" : undefined} className={stateOfShift(s) === "needs_coverage" ? "bg-red-50/40" : ""}>
      <tr className={`border-t border-slate-200 align-top ${tone}`}>
        {withDate ? clientCell : timeCell}
        {withDate ? timeCell : clientCell}
        <td className="py-1 pr-3 text-slate-800">{s.serviceName ?? "Service"} <VisitKindChips shift={s} hybrid={hybrid} /></td>
        <td className="py-1 pr-3 text-slate-800">{who}</td>
        {withDate ? <td className="py-1 pr-3 text-slate-800">{calledOut ? s.lastCalloutReason ?? "Not recorded" : "—"}</td> : null}
        <td className="py-1 pr-3">{chip}</td>
        <td className="py-0.5 pr-2 text-right">{rowActions}</td>
      </tr>
      {hasNotes ? <tr><td colSpan={COLS + (withDate ? 1 : 0)} className="space-y-0 pb-0.5 pl-2 text-xs">{notes}</td></tr> : null}
      {formsDrawer}
      {alertDrawer}
    </tbody>
  );
}

/** A list of shifts: a compact table on desktop, compact rows on a phone. */
/** hideHeader: a later day table keeps its column headers for screen readers but does not repeat them on screen (one visible header per page section). */
function ShiftList({ shifts, canManage, onDone, focusShift, autoAssign, withDate = false, label, hideHeader = false }: { shifts: Shift[]; canManage: boolean; onDone: (text: string) => void; focusShift: string | null; autoAssign: boolean; withDate?: boolean; label: string; hideHeader?: boolean }) {
  const narrow = useIsNarrow();
  // Every day list and the unfilled list sort with the shared pattern (Time / Client / When / Service / Caregiver / Status). Without a choice the list keeps the server's time order.
  const { rows: ordered, sort } = useSortedRows(shifts, {
    time: { get: (x) => x.startsAt, kind: "date" },
    client: { get: (x) => x.clientName ?? x.clientCode },
    service: { get: (x) => x.serviceName },
    caregiver: { get: (x) => x.caregiverName },
    reason: { get: (x) => x.lastCalloutReason },
    status: { get: (x) => stateOfShift(x) },
  });
  // A later day table keeps its headings for screen readers only, so those are plain headings; visible headings sort.
  const th = (fallback: "client" | "time" | "service" | "caregiver" | "reason" | "status", text: string, cls: string, kind?: "date", override?: "client" | "time") => {
    const column = override ?? fallback;
    return hideHeader ? <th scope="col" className={cls}>{text}</th> : <SortTh sort={sort} column={column} {...(kind ? { kind } : {})} className={cls}>{text}</SortTh>;
  };
  const hybrid = hybridClientIds(shifts);
  const rows = ordered.map((s) => <ShiftRow key={s.shiftId} s={s} canManage={canManage} onDone={onDone} highlight={s.shiftId === focusShift} autoAssign={s.shiftId === focusShift && autoAssign} withDate={withDate} hybrid={hybrid.has(s.clientId)} />);
  if (narrow) return (
    <>
      {!hideHeader && shifts.length > 1 ? <div className="mb-1 flex flex-wrap items-center gap-3 text-xs text-slate-600" role="group" aria-label={`Sort ${label} by`}><span>Sort by</span><SortButton sort={sort} column="time" kind="date">Time</SortButton><SortButton sort={sort} column="client">Client</SortButton><SortButton sort={sort} column="status">Status</SortButton></div> : null}
      <ul aria-label={label} className="space-y-1.5">{rows}</ul>
    </>
  );
  return (
    <div className="relative overflow-x-auto">
    <table aria-label={label} className="w-full border-collapse text-left text-sm">
      <thead className={hideHeader ? "sr-only" : "text-xs font-semibold uppercase tracking-wide text-slate-600"}>
        <tr>
          {th("client", withDate ? "Client" : "Time", "py-1 pl-2 pr-3", withDate ? undefined : "date", withDate ? "client" : "time")}
          {th(withDate ? "time" : "client", withDate ? "When" : "Client", "py-1 pr-3", withDate ? "date" : undefined)}
          {th("service", "Service", "py-1 pr-3")}
          {th("caregiver", "Caregiver", "py-1 pr-3")}
          {withDate ? th("reason", "Call-out reason", "py-1 pr-3") : null}
          {th("status", "Status", "py-1 pr-3")}
          <th scope="col" className="py-1 pr-2 text-right"><span className="sr-only">Actions</span></th>
        </tr>
      </thead>
      {rows}
    </table>
    </div>
  );
}

/** Staff schedule: a day, a week (the default) or a month. Two counted groups come first: upcoming shifts that need coverage, and past shifts that need review. Links from Action needed arrive with ?shift=, ?at=, ?client=, ?coverage=1, ?pickups=1 or ?reconcile=1. */
export function SchedulePage() {
  return <ScheduleColorProvider><SchedulePageBody /></ScheduleColorProvider>;
}

function SchedulePageBody() {
  const headerOffice = useHeaderOffice();
  const officeLimited = useOfficeAccess()?.limited === true;
  const api = useAwsApi();
  const { activeOrganizationId, hasPermission } = useOrganization();
  const { today, dayLabel, tz } = useAgencyClock();
  const coverage = useCoverageReadiness(hasPermission("shifts.manage"));
  const [params] = useSearchParams();
  const focusShift = params.get("shift");
  const at = params.get("at");
  const atDate = at && !Number.isNaN(Date.parse(at)) ? new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date(at)) : null;
  const [view, setView] = useState<CalendarView>("week");
  const [from, setFrom] = useState(atDate ?? today);
  const [onlyOpen, setOnlyOpen] = useState(params.get("coverage") === "1");
  const [filters, setFilters] = useState<ShiftFilters>({ ...ACTIVE_FILTERS, client: params.get("client") ?? "", ...(params.get("client") ? { show: "all" as const } : {}) });
  // One client's calendar is the record of the services delivered to them, so choosing a client shows finished visits too; Show can still narrow it.
  const chooseFilters = (next: ShiftFilters) => setFilters(next.client && next.client !== filters.client && next.show === "active" ? { ...next, show: "all" } : next);
  const [adding, setAdding] = useState(false);
  const [cleaning, setCleaning] = useState(false);   // the cancel-or-archive panel, opened from the heading
  const [addMode, setAddMode] = useState<"one" | "repeat">("one");
  const canAdd = hasPermission("shifts.manage");
  useEffect(() => { if (params.get("add") === "1" && canAdd) setAdding(true); }, [params, canAdd]);
  useEffect(() => { for (const id of ["pickups", "reconcile"]) if (params.get(id) === "1") document.getElementById(id)?.scrollIntoView?.({ block: "start" }); }, [params]);
  const [showSeries, setShowSeries] = useState(false);
  const [showLimits, setShowLimits] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [rejectedDates, setRejectedDates] = useState<RejectedDate[]>([]);
  const showNotice = (t: string, rejected: RejectedDate[] = []) => { setNotice(t); setRejectedDates(rejected); };
  const canManage = hasPermission("shifts.manage");
  const { from: rangeFrom, to } = viewRange(view, from);
  const shifts = useQuery({
    queryKey: ["aws-shifts", activeOrganizationId, rangeFrom, to],
    queryFn: async () => (await api.get<{ shifts: Shift[] }>("/v1/shifts", { organizationId: activeOrganizationId, from: rangeFrom, to })).shifts,
    enabled: !!activeOrganizationId && (canManage || hasPermission("visits.manage")),
  });
  const past = useShiftsToReconcile();
  const adjustments = useVisitAdjustments(rangeFrom, to);
  const filtered = useMemo(() => applyFilters(shifts.data ?? [], filters, today), [shifts.data, filters, today]);
  const hiddenInHistory = useMemo(() => (filters.show === "active" ? (shifts.data ?? []).filter((s) => isHistoryShift(s, today)).length : 0), [shifts.data, filters.show, today]);
  // Upcoming shifts without a caregiver, by start time. They are listed once, in the first group; the day lists below hold everything else.
  // "Needs coverage" is the SERVER's decision (display state, 0075): a shift that has not ended and has nobody to work it. A running shift is included (it is Critical);
  // an ended shift is never included (it is a past shift to review). The browser clock is not used.
  const uncovered = useMemo(() => filtered.filter((s) => stateOfShift(s) === "needs_coverage").sort((a, b) => a.startsAt.localeCompare(b.startsAt)), [filtered]);
  const byDay = useMemo(() => {
    const out = new Map<string, Shift[]>();
    for (const s of filtered) {
      if (uncovered.includes(s)) continue;
      if (onlyOpen && stateOfShift(s) !== "needs_coverage") continue;
      out.set(s.localDate, [...(out.get(s.localDate) ?? []), s]);
    }
    return out;
  }, [filtered, onlyOpen, uncovered]);
  // Caregivers on upcoming shifts who have not signed in: they cannot verify a visit in Ogevia until they do. One row per caregiver, one action.
  const notSignedIn = useMemo(() => {
    const by = new Map<string, { id: string; name: string; shifts: number }>();
    for (const x of filtered) {
      if (!x.caregiverRecordId || x.hasSignIn || Date.parse(x.endsAt) <= Date.now() || ["cancelled", "completed"].includes(stateOfShift(x))) continue;
      const cur = by.get(x.caregiverRecordId);
      by.set(x.caregiverRecordId, { id: x.caregiverRecordId, name: nameWithCode(x.caregiverName, x.caregiverCode, x.caregiverDuplicateName), shifts: (cur?.shifts ?? 0) + 1 });
    }
    return [...by.values()];
  }, [filtered]);
  // Alerts and emails link to /schedule. A caregiver has no office schedule, so send them to the board where open shifts can be requested.
  if (!canManage && !hasPermission("visits.manage") && hasPermission("availability.manage_own")) return <Navigate to={`/my-shifts${params.get("shift") ? `?shift=${encodeURIComponent(params.get("shift")!)}` : ""}`} replace />;
  if (!canManage && !hasPermission("visits.manage")) return <p className="text-sm text-slate-600">You do not have access to the schedule.</p>;
  const unit = view === "day" ? "day" : view === "week" ? "week" : "month";
  const monthly = isMonthly(view);
  const totals = monthTotals(applyFilters(shifts.data ?? [], { ...filters, show: "all" }, today));   // every shift of the month for the chosen client/caregiver/service, finished ones included
  const link = "inline-flex min-h-11 items-center px-1 text-sm font-medium text-og-link underline underline-offset-2 md:min-h-8";
  const pastCount = past.data?.length ?? 0;
  const coverageOnly = params.get("coverage") === "1";
  const exceptionCount = uncovered.length + pastCount + notSignedIn.length;
  const exceptionsUnavailable = shifts.isError || past.isError;
  // The counts follow the office scope the server applies, so the words must too.
  const countScope = headerOffice ? "Selected office" : officeLimited ? "Your offices" : "Agency-wide";
  return (
    <AdjustmentsProvider value={adjustments}>
    <div className="max-w-5xl space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <div className="flex items-center gap-1.5"><h1 className="text-xl font-bold tracking-tight text-og-ink">Schedule</h1><InfoTip label="About Schedule" title="Schedule">Pick a day, week or month. Items that need action are in one list above the calendar. Add shift opens a side panel; repeating shifts and hours and limits are under More.</InfoTip></div>
        {canManage ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="secondary" className="min-h-11" aria-expanded={cleaning} aria-controls="shift-cleanup" onClick={() => setCleaning((o) => !o)}>Cancel or archive old shifts</Button>
            <Button type="button" className="min-h-11" onClick={() => { setAdding(true); setAddMode("one"); setNotice(null); }} aria-haspopup="dialog">Add shift</Button>
          </div>
        ) : null}
      </div>
      {coverage.data && coverage.data.summary.blocking > 0 ? (
        <p role="alert" data-testid="coverage-banner" className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-900">
          {coverage.data.summary.blocking} open-shift alert{coverage.data.summary.blocking === 1 ? "" : "s"} will not reach any caregiver until something is fixed. <Link to="/coverage-readiness" className="font-semibold underline">See what to fix</Link>
        </p>
      ) : null}
      <SeriesDecisions canManage={canManage} />
      <Drawer open={adding && canManage} title={addMode === "one" ? "Add shift" : "Repeat visits"} help="Schedules one shift or a repeating series." onClose={() => setAdding(false)}>
        <div role="group" aria-label="How often" className="mb-3 inline-flex overflow-hidden rounded-lg border border-og-line">
          {([["one", "One shift"], ["repeat", "Repeating"]] as const).map(([k, label]) => (
            <button key={k} type="button" aria-pressed={addMode === k} onClick={() => setAddMode(k)} className={`min-h-11 px-4 text-sm font-medium ${addMode === k ? "bg-og-accent text-white" : "bg-og-card text-og-ink"}`}>{label}</button>
          ))}
        </div>
        {addMode === "one"
          ? <AddShiftForm initialClientId={params.get("client") ?? ""} onDone={(t) => { setAdding(false); setNotice(t); }} />
          : <RecurringSeriesForm today={today} onDone={(t, rej) => { setAdding(false); showNotice(t, rej); }} />}
      </Drawer>
      {notice ? <p role="status" className="text-sm text-emerald-800">{notice}</p> : null}
      <RejectedDates items={rejectedDates} />
      {canManage ? <ShiftCleanup shifts={shifts.data ?? []} onDone={showNotice} open={cleaning} onClose={() => setCleaning(false)} /> : null}
      <details open={exceptionCount > 0 || exceptionsUnavailable} className="rounded-lg border border-amber-300 bg-amber-50/60" data-testid="exceptions-panel">
        <summary className="flex min-h-12 cursor-pointer items-center gap-2 px-3 text-sm font-semibold text-og-ink">
          <span aria-hidden="true">{exceptionsUnavailable ? "!" : exceptionCount > 0 ? "▲" : "✓"}</span>
          {exceptionsUnavailable ? "Some items could not be loaded. They are not zero." : exceptionCount > 0 ? `${exceptionCount} need action` : "Nothing needs action"}
          {!exceptionsUnavailable && exceptionCount > 0 ? <span className="font-normal text-og-sub">{uncovered.length} unfilled (upcoming) · {pastCount} past {pastCount === 1 ? "shift" : "shifts"} to review <InfoTip label="About past shifts">Historical backlog: the same items the Dashboard lists under Historical backlog.</InfoTip>{notSignedIn.length > 0 ? ` · ${notSignedIn.length} not signed in` : ""}</span> : null}
        </summary>
        <div className="space-y-3 border-t border-amber-300 bg-og-card px-3 py-2">
          <TierLine scope={`${countScope}, any date (the same counts as the Dashboard)`} />
          <div data-testid="schedule-scope"><HelpLine label="What is listed below">Below: unfilled shifts for the {unit} shown (Upcoming), and every past shift awaiting review (Historical backlog). The counts above are {countScope === "Agency-wide" ? "agency-wide" : countScope === "Selected office" ? "for the selected office" : "for your offices"} and open the full list, each row with the client's calendar.</HelpLine></div>
          {canManage ? <div id="pickups"><PickupRequestsPanel onDone={showNotice} /></div> : null}
          <section aria-labelledby="upcoming-heading" className="space-y-1">
            <div className="flex flex-wrap items-baseline gap-x-3">
              <h2 id="upcoming-heading" className="text-sm font-semibold text-slate-950">Needs coverage ({uncovered.length})</h2><InfoTip label="About this section">Upcoming shifts that have no caregiver.</InfoTip>
              {shifts.isLoading ? <p className="text-sm text-slate-500">Loading…</p> : null}
              {shifts.data && uncovered.length === 0 ? <p className="text-sm text-slate-600">All shifts this {unit} are covered.</p> : null}
            </div>
            {shifts.isError ? <p role="alert" className="text-sm text-red-700">Shifts could not be loaded. {(shifts.error as Error).message}</p> : null}
            {uncovered.length > 0 ? <ShiftList label="Shifts needing coverage" shifts={uncovered} canManage={canManage} onDone={setNotice} focusShift={focusShift} autoAssign={params.get("coverage") === "1"} withDate /> : null}
          </section>
          {canManage ? (
            <section id="reconcile" aria-labelledby="past-heading" className="space-y-1">
              <div className="flex flex-wrap items-baseline gap-x-3">
                <h2 id="past-heading" className="text-sm font-semibold text-slate-950">Past: need review {past.data ? `(${pastCount})` : ""}</h2><InfoTip label="About this section">Past shifts that still need a review.</InfoTip>
                {past.isError ? <p role="status" className="text-sm text-red-700">Past shifts could not be loaded. Refresh the page.</p> : null}
                {past.data && pastCount === 0 ? <p className="text-sm text-slate-600">No past shifts to review.</p> : null}
              </div>
              <ReconcileShiftsPanel onDone={showNotice} />
            </section>
          ) : null}
          {canManage && notSignedIn.length > 0 ? (
            <section aria-labelledby="nosignin-heading" className="space-y-1" data-testid="not-signed-in">
              <div className="flex items-center gap-1.5"><h2 id="nosignin-heading" className="text-sm font-semibold text-slate-950">Not signed in ({notSignedIn.length})</h2><InfoTip label="About this section">Caregivers on upcoming shifts who have not signed in yet.</InfoTip></div>
              <ul className="divide-y divide-slate-200 rounded-md border border-slate-200">
                {notSignedIn.map((c) => (
                  <li key={c.id} className="flex flex-wrap items-center gap-x-3 gap-y-0 px-3 py-1 text-sm">
                    <span className="min-w-0 flex-1"><span className="font-semibold">{c.name}</span><span className="block text-xs text-slate-600">{c.shifts} upcoming {c.shifts === 1 ? "shift" : "shifts"} · cannot verify a visit until they sign in</span></span>
                    <Link to={`/care-team/${c.id}`} className={link}>Send sign-in link</Link>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          <p><Link to="/action-needed" className={link}>See everything that needs action</Link></p>
        </div>
      </details>
      {showSeries && canManage ? <Card className="space-y-2 p-3"><div className="flex items-center gap-1.5"><h2 className="text-base font-semibold text-slate-950">Manage repeating shifts</h2><InfoTip label="About Manage repeating shifts">Create and change shifts that repeat.</InfoTip></div><SeriesList today={today} onDone={showNotice} /></Card> : null}
      {showLimits ? <Card className="p-3"><div className="flex items-center gap-1.5 mb-2"><h2 className="text-base font-semibold text-slate-950">Hours and limits</h2><InfoTip label="About Hours and limits">Weekly scheduled hours and work-hour limits.</InfoTip></div><HourLimitsPanel from={rangeFrom} to={to} canManage={canManage} /></Card> : null}
      {coverageOnly ? <div className="flex items-center gap-1.5"><h2 className="text-base font-semibold">Coverage date range</h2><InfoTip label="About Coverage date range">The dates used to count shifts needing coverage.</InfoTip></div> : null}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <ViewTabs view={view} onChange={(v) => { setView(v); if (v === "week") setFrom((f) => (monthly ? (f.slice(0, 7) === today.slice(0, 7) ? today : `${f.slice(0, 7)}-01`) : f)); }} />
        <Button type="button" variant="secondary" className="min-h-11 md:min-h-8 md:py-0" onClick={() => setFrom(stepAnchor(view, from, -1))}>← Previous {unit}</Button>
        <div className="flex items-center gap-1.5"><label htmlFor="sh-from" className="text-xs font-medium text-slate-700">{view === "day" ? "Day" : view === "week" ? "Week starting" : "Month"}</label>{monthly
          ? <input id="sh-from" type="month" value={from.slice(0, 7)} onChange={(e) => e.target.value && setFrom(`${e.target.value}-01`)} className="block min-h-11 rounded-lg border border-slate-200 px-2 text-base md:min-h-8 md:py-0 md:text-sm" />
          : <input id="sh-from" type="date" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} className="block min-h-11 rounded-lg border border-slate-200 px-2 text-base md:min-h-8 md:py-0 md:text-sm" />}</div>
        <Button type="button" variant="secondary" className="min-h-11 md:min-h-8 md:py-0" onClick={() => setFrom(stepAnchor(view, from, 1))}>Next {unit} →</Button>
        <label className="flex min-h-11 items-center gap-1.5 text-sm text-slate-800 md:min-h-8"><input type="checkbox" className="h-4 w-4" checked={onlyOpen} onChange={(e) => setOnlyOpen(e.target.checked)} /> Needs coverage only</label>
        {!coverageOnly ? <ScheduleColorPicker /> : null}
        <FilterBar shifts={shifts.data ?? []} filters={filters} onChange={chooseFilters} hidden={hiddenInHistory} />
        {canManage ? (
          <details className="relative">
            <summary className="inline-flex min-h-11 cursor-pointer items-center px-1 text-sm font-medium text-og-link underline underline-offset-2 md:min-h-8">More</summary>
            <div className="absolute z-20 mt-1 flex w-56 flex-col rounded-lg border border-og-line bg-og-card p-1 shadow-lg">
              <button type="button" className={`${link} justify-start`} onClick={() => setShowSeries((x) => !x)} aria-expanded={showSeries}>Manage repeating shifts</button>
              <button type="button" className={`${link} justify-start`} onClick={() => setShowLimits((x) => !x)} aria-expanded={showLimits}>Hours and limits</button>
            </div>
          </details>
        ) : null}
      </div>
      {!coverageOnly && view !== "month" && shifts.data ? <ScheduleColorLegend shifts={filtered} /> : null}
      {!coverageOnly && monthly && shifts.data ? (
        <p className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800" data-testid="month-totals">
          <strong>{totals.shifts}</strong> {totals.shifts === 1 ? "shift" : "shifts"} · Scheduled <strong>{formatDuration(totals.scheduledMinutes)}</strong> · Worked per visit records <strong>{formatDuration(totals.workedMinutes)}</strong> · Unfilled <strong>{totals.unfilled}</strong> · Cancelled <strong>{totals.cancelled}</strong>
        </p>
      ) : null}
      {!coverageOnly && monthly && filters.client ? <ClientCalendarHours clientId={filters.client} month={from.slice(0, 7)} /> : null}
      {!coverageOnly && view === "month" && shifts.data ? <MonthGrid anchor={from} shifts={filtered.filter((s) => !onlyOpen || stateOfShift(s) === "needs_coverage")} onPickDay={(d) => { setView("day"); setFrom(d); }} /> : null}
      {!coverageOnly && view !== "month" && shifts.data && byDay.size === 0 ? <p className="text-sm text-slate-600">{hasFilters(filters) ? "No other shifts match these filters." : uncovered.length > 0 ? `No other shifts this ${unit}.` : `No shifts this ${unit}.`}</p> : null}
      {!coverageOnly && view !== "month" ? [...byDay.entries()].map(([d, list], i) => (
        <section key={d} aria-label={dayLabel(d)}>
          <div className="flex items-center gap-1.5"><h2 className="mt-1 rounded-sm bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-800">{dayLabel(d)}</h2><InfoTip label={`About ${dayLabel(d)}`}>Shifts on this day.</InfoTip></div>
          <ShiftList label={`Shifts on ${dayLabel(d)}`} shifts={list} canManage={canManage} onDone={setNotice} focusShift={focusShift} autoAssign={params.get("coverage") === "1"} hideHeader={i > 0} />
        </section>
      )) : null}
    </div>
    </AdjustmentsProvider>
  );
}

interface OpenShift { shiftId: string; startsAt: string; endsAt: string; minutes: number; clientCode: string; city?: string | null; officeName?: string | null; serviceName: string | null; coverageState: string; myRequestStatus?: "requested" | null }

function useOpenShifts() {
  const api = useAwsApi();
  const { activeOrganizationId } = useOrganization();
  return useQuery({
    queryKey: ["aws-open-shifts", activeOrganizationId],
    queryFn: async () => (await api.get<{ shifts: OpenShift[] }>("/v1/open-shifts", { organizationId: activeOrganizationId })).shifts,
    enabled: !!activeOrganizationId,
  });
}

/** The caregiver opened an alert for one shift. If it is open, the board below puts it first with the request button (or Requested, once asked). Otherwise say what it is now. */
function AlertShiftStatus({ shiftId }: { shiftId: string }) {
  const { t } = useCgT();
  const api = useAwsApi();
  const { activeOrganizationId } = useOrganization();
  const { when, time } = useAgencyClock();
  const open = useOpenShifts();
  const info = useQuery({
    queryKey: ["aws-alert-shift", activeOrganizationId, shiftId],
    queryFn: async () => (await api.get<{ alertShift?: CoverShiftSummary }>("/v1/open-shifts", { organizationId: activeOrganizationId, shiftId })).alertShift ?? null,
    enabled: !!activeOrganizationId,
    retry: false,
  });
  // The page must never be silent about the shift an alert pointed at: say it is being checked, and say plainly when it could not be checked.
  const note = "rounded-lg border border-slate-300 bg-slate-50 p-2 text-sm font-semibold text-slate-900";
  if (open.isError) return <p role="alert" data-testid="alert-shift-status" data-status="error" className={note}>{t("cg.shell.sched.alert.checkFailed")}</p>;
  if (!open.data || info.isLoading) return <p role="status" data-testid="alert-shift-status" data-status="loading" className={note}>{t("cg.shell.sched.alert.checking")}</p>;
  if (open.data.some((o) => o.shiftId === shiftId)) return null;                       // the board card below says it
  if (info.isError) return <p role="status" data-testid="alert-shift-status" className="rounded-lg border border-slate-300 bg-slate-50 p-2 text-sm font-semibold text-slate-900">{t("cg.shell.sched.alert.loadFailed")}</p>;
  if (!info.data) return <p role="status" data-testid="alert-shift-status" data-status="unavailable" className="rounded-lg border border-slate-300 bg-slate-50 p-2 text-sm font-semibold text-slate-900">{t("cg.shell.cover.sentence.unavailable")}</p>;
  const sh = info.data;
  return (
    <div role="status" data-testid="alert-shift-status" data-status={sh.status} className={`rounded-lg border p-2 text-sm ${sh.status === "yours" ? "border-emerald-300 bg-emerald-50" : "border-slate-300 bg-slate-50"}`}>
      <p className="font-semibold text-slate-950">{t(`cg.shell.cover.sentence.${sh.status}`)}</p>
      {sh.startsAt && sh.status !== "unavailable" ? <p className="text-slate-800">{when(sh.startsAt)}–{time(sh.endsAt)}{sh.serviceName ? ` · ${sh.serviceName}` : ""}{sh.city ? ` · ${sh.city}` : ""}</p> : null}
      {sh.officeName && sh.status !== "unavailable" ? <p className="text-xs text-slate-600" data-testid="alert-shift-office">{t("cg.shell.sched.open.coordinatedBy", { office: sh.officeName })}</p> : null}
    </div>
  );
}

/** Wave 1 (G09), changed by 0063: open shifts the caregiver is assigned to. Asking sends a request; the office confirms one caregiver. */
/** What happened to this caregiver's own recent pickup requests (approved, not chosen, another caregiver chosen). Status and shift time only; the office's reason is never shown here. */
function PickupDecisions() {
  const { t } = useCgT();
  const api = useAwsApi();
  const { activeOrganizationId } = useOrganization();
  const { when, time } = useAgencyClock();
  // The serviceDelivery switch decides whether this route exists: off (404) or refused (403) shows nothing at all; any other failure is shown.
  const q = useQuery({
    queryKey: ["aws-my-pickup-decisions", activeOrganizationId],
    queryFn: async () => (await api.get<{ decisions: Array<{ shiftId: string; status: string; decidedAt: string; startsAt: string; endsAt: string; serviceName: string | null }> }>("/v1/my-pickup-decisions", { organizationId: activeOrganizationId })).decisions,
    enabled: !!activeOrganizationId, retry: false,
  });
  if (q.isError && isSwitchedOff(q.error)) return null;
  if (q.isError) return <p role="alert" className="text-sm text-red-700">{t("cg.shell.sched.decisions.loadFailed")}</p>;
  if (!q.data || q.data.length === 0) return null;
  const word = (st: string) => t(st === "confirmed" ? "cg.shell.sched.decisions.confirmed" : st === "declined" ? "cg.shell.sched.decisions.declined" : "cg.shell.sched.decisions.superseded");
  return (
    <section aria-labelledby="pickup-decisions-heading" className="space-y-1" data-testid="pickup-decisions">
      <h2 id="pickup-decisions-heading" className="text-base font-semibold text-slate-950">{t("cg.shell.sched.decisions.heading")}</h2>
      <ul className="space-y-1">
        {q.data.map((d) => (
          <li key={`${d.shiftId}-${d.decidedAt}`} className="rounded-lg border border-slate-200 bg-white p-2 text-sm text-slate-900">
            <span className="font-semibold">{when(d.startsAt)}–{time(d.endsAt)}</span>{d.serviceName ? ` · ${d.serviceName}` : ""} · <span data-testid="pickup-decision-status">{word(d.status)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function OpenShiftsSection({ onPicked, focusId }: { onPicked: (text: string) => void; focusId?: string | null }) {
  const { t } = useCgT();
  const api = useAwsApi();
  const queryClient = useQueryClient();
  const { activeOrganizationId } = useOrganization();
  const { when, time } = useAgencyClock();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<{ shiftId: string; text: string } | null>(null);
  // One key per shift, so a double tap or a retry is the same request.
  const keys = useRef(new Map<string, string>());
  const open = useOpenShifts();
  async function pickUp(shiftId: string) {
    if (busyId) return;
    if (!keys.current.has(shiftId)) keys.current.set(shiftId, newIdempotencyKey());
    setBusyId(shiftId);
    setError(null);
    try {
      await api.post(`/v1/shifts/${encodeURIComponent(shiftId)}/pickup`, { organizationId: activeOrganizationId }, { idempotencyKey: keys.current.get(shiftId)! });
      keys.current.delete(shiftId);
      onPicked(t("cg.shell.sched.open.requestSent"));
    } catch (cause) {
      keys.current.delete(shiftId);
      setError({ shiftId, text: message(cause, t("cg.shell.sched.open.requestFailed")) });
    } finally {
      setBusyId(null);
      // Whatever happened, show the true state: someone else may have been confirmed.
      await refreshAfterShiftChange(queryClient);
    }
  }
  async function withdraw(shiftId: string) {
    if (busyId) return;
    setBusyId(shiftId);
    setError(null);
    try {
      await api.post(`/v1/shifts/${encodeURIComponent(shiftId)}/pickup/withdraw`, { organizationId: activeOrganizationId });
      onPicked(t("cg.shell.sched.open.withdrawn"));
    } catch (cause) {
      setError({ shiftId, text: message(cause, t("cg.shell.sched.open.withdrawFailed")) });
    } finally {
      setBusyId(null);
      await refreshAfterShiftChange(queryClient);
    }
  }
  if (open.isError) return <p role="alert" className="text-sm text-red-700">{t("cg.shell.sched.open.loadFailed")}</p>;
  if (!open.data || open.data.length === 0) return null;
  return (
    <section aria-labelledby="open-shifts-heading" className="space-y-2">
      <h2 id="open-shifts-heading" className="text-base font-semibold text-slate-950">{t("cg.shell.sched.open.heading")}</h2>
      <Hint details={t("cg.shell.sched.open.hintDetails")}>{t("cg.shell.sched.open.hint")}</Hint>
      <ul className="space-y-1.5">
        {[...open.data].sort((a, b) => Number(b.shiftId === focusId) - Number(a.shiftId === focusId)).map((s) => (
          <li key={s.shiftId} data-testid={s.shiftId === focusId ? "alert-shift" : undefined} ref={s.shiftId === focusId ? (el) => el?.scrollIntoView?.({ block: "center" }) : undefined}
            className={`rounded-lg border p-2 ${s.shiftId === focusId ? "border-sky-600 bg-sky-100 ring-2 ring-sky-500" : "border-sky-200 bg-sky-50"}`}>
            {s.shiftId === focusId ? <p className="text-xs font-semibold uppercase text-sky-900">{t("cg.shell.sched.open.fromAlert")}</p> : null}
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <div className="min-w-0">
                <p className="font-semibold text-slate-950">{when(s.startsAt)}–{time(s.endsAt)}</p>
                <p className="text-sm text-slate-800">{t("cg.shell.sched.open.client", { code: s.clientCode })}{s.city ? ` · ${s.city}` : ""}{s.serviceName ? ` · ${s.serviceName}` : ""} · {formatDuration(s.minutes)}</p>
                {s.officeName ? <p className="text-xs text-slate-600" data-testid="open-shift-office">{t("cg.shell.sched.open.coordinatedBy", { office: s.officeName })}</p> : null}
              </div>
              {s.myRequestStatus === "requested" ? (
                <div className="flex flex-wrap items-center gap-2">
                  <span data-testid="requested-badge" className="rounded-full bg-amber-100 px-3 py-1 text-sm font-semibold text-amber-900">{t("cg.shell.sched.open.requestedBadge")}</span>
                  <Button type="button" variant="secondary" className="min-h-11" disabled={busyId !== null} loading={busyId === s.shiftId} onClick={() => void withdraw(s.shiftId)}>{t("cg.shell.sched.open.withdraw")}</Button>
                </div>
              ) : (
                <Button type="button" className="min-h-11" disabled={busyId !== null} loading={busyId === s.shiftId} onClick={() => void pickUp(s.shiftId)}>{t("cg.shell.sched.open.request")}</Button>
              )}
            </div>
            {error?.shiftId === s.shiftId ? <p role="alert" className="mt-1 text-sm text-red-700">{error.text}</p> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Caregiver: upcoming shifts (next 14 days) and "I can't make it". */
/** Owner decision 2026-12-22: My Schedule is the caregiver's landing. This card answers "what do I do now": the visit in progress, else the next shift today, else nothing. It adds no tab and no new data: it reads /v1/visits/active and today's rows from /v1/my-shifts. */
function TodayNextAction({ shifts, today, dateOf }: { shifts: MyShift[] | undefined; today: string; dateOf: (iso: string) => string }) {
  const { t, locale } = useCgT();
  const api = useAwsApi();
  const { activeOrganizationId } = useOrganization();
  const { time } = useAgencyClock();
  const active = useQuery({
    queryKey: ["aws-my-active-visit", activeOrganizationId],
    queryFn: async () => (await api.get<{ visit: { clientCode?: string; client_code?: string } | null }>("/v1/visits/active", { organizationId: activeOrganizationId })).visit,
    enabled: !!activeOrganizationId, retry: false,
  });
  void locale;
  const now = Date.now();
  const mine = (shifts ?? []).filter((s) => dateOf(s.startsAt) === today && s.coverageState !== "called_out" && s.coverageState !== "cancelled");
  const next = mine.filter((s) => Date.parse(s.endsAt) > now).sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))[0];
  if (active.data) return (
    <section data-testid="today-next-action" aria-label={t("cg.shell.sched.next.label")} className="rounded-xl border border-emerald-300 bg-emerald-50 p-3">
      <p className="font-semibold text-emerald-950">{t("cg.shell.sched.next.active")}</p>
      <Link className="mt-2 inline-flex min-h-11 items-center rounded-lg bg-[#182b54] px-4 text-sm font-semibold text-white" to="/service-verification">{t("cg.shell.sched.next.endVisit")}</Link>
    </section>
  );
  if (!shifts || active.isLoading) return null;
  if (!next) return <p data-testid="today-next-action" className="rounded-xl border border-og-line bg-og-card p-3 text-sm text-og-sub">{t("cg.shell.sched.next.none")}</p>;
  return (
    <section data-testid="today-next-action" aria-label={t("cg.shell.sched.next.label")} className="rounded-xl border border-og-line bg-og-card p-3">
      <p className="text-xs font-semibold uppercase tracking-wide text-og-sub">{t(Date.parse(next.startsAt) <= now ? "cg.shell.sched.next.now" : "cg.shell.sched.next.upNext")}</p>
      <p className="mt-0.5 font-semibold text-slate-950">{time(next.startsAt)}–{time(next.endsAt)}{next.serviceName ? ` · ${next.serviceName}` : ""}</p>
      <p className="text-sm text-slate-800">{next.clientName || next.clientCode}</p>
      <Link className="mt-2 inline-flex min-h-11 items-center rounded-lg bg-[#182b54] px-4 text-sm font-semibold text-white" to="/service-verification">{t("cg.shell.sched.next.start")}</Link>
    </section>
  );
}

export function MyShiftsPage() {
  const { t, locale, language } = useCgT();
  const api = useAwsApi();
  const queryClient = useQueryClient();
  const { activeOrganizationId } = useOrganization();
  const { today, time, tz } = useAgencyClock();
  const [selectedDate, setSelectedDate] = useState(today);
  const [urlParams] = useSearchParams();
  const alertShift = /^[0-9a-f-]{36}$/i.test(urlParams.get("shift") ?? "") ? urlParams.get("shift") : null;
  const [open, setOpen] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [state, setState] = useState<{ busy: boolean; error: string | null; done: string | null }>({ busy: false, error: null, done: null });
  const key = useRef(newIdempotencyKey());
  const shifts = useQuery({
    queryKey: ["aws-my-shifts", activeOrganizationId],
    queryFn: async () => (await api.get<{ shifts: MyShift[] }>("/v1/my-shifts", { organizationId: activeOrganizationId })).shifts,
    enabled: !!activeOrganizationId,
  });
  const dateOf = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date(iso));
  const displayDate = (date: string, options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" }).format(new Date(`${date}T12:00:00Z`));
  const weekStart = agencyDateOffset(selectedDate, -new Date(`${selectedDate}T12:00:00Z`).getUTCDay());
  const days = Array.from({ length: 7 }, (_, index) => agencyDateOffset(weekStart, index));
  const datesWithShifts = new Set((shifts.data ?? []).map((shift) => dateOf(shift.startsAt)));
  const visible = (shifts.data ?? []).filter((shift) => dateOf(shift.startsAt) === selectedDate);
  const sharedForShifts = sharedNames(visible.map((s) => s.clientName));
  async function callOut(id: string) {
    if (reason.trim().length < 3) return setState({ busy: false, error: t("cg.shell.sched.reasonMissing"), done: null });
    setState({ busy: true, error: null, done: null });
    try {
      await api.post(`/v1/my-shifts/${encodeURIComponent(id)}/callout`, { organizationId: activeOrganizationId, reason: reason.trim() }, { idempotencyKey: key.current });
      key.current = newIdempotencyKey();
      await refreshAfterShiftChange(queryClient);
      setOpen(null); setReason("");
      setState({ busy: false, error: null, done: t("cg.shell.sched.calloutSent") });
    } catch (cause) {
      setState({ busy: false, error: message(cause, t("cg.shell.sched.calloutFailed")), done: null });
    }
  }
  return (
    <div className="max-w-xl space-y-3">
      <TodayNextAction shifts={shifts.data} today={today} dateOf={dateOf} />
      <section aria-label={t("cg.shell.sched.calendarLabel")} className="overflow-hidden rounded-xl border border-og-line bg-og-card">
        <div className="flex items-center justify-between bg-[#182b54] px-2 text-white">
          <button type="button" className="min-h-11 min-w-11 text-lg" aria-label={t("cg.shell.sched.prevWeek")} disabled={weekStart <= agencyDateOffset(today, -7)} onClick={() => setSelectedDate(agencyDateOffset(selectedDate, -7))}>‹</button>
          <h1 className="text-base font-bold">{t("cg.shell.sched.title", { month: displayDate(selectedDate, { month: "long", year: "numeric" }) })}</h1>
          <button type="button" className="min-h-11 min-w-11 text-lg" aria-label={t("cg.shell.sched.nextWeek")} disabled={agencyDateOffset(weekStart, 7) > agencyDateOffset(today, 13)} onClick={() => setSelectedDate(agencyDateOffset(selectedDate, 7))}>›</button>
        </div>
        <div className="grid grid-cols-7 gap-0.5 p-2">
          {days.map((date) => <button key={date} type="button" aria-pressed={selectedDate === date}
            aria-label={`${displayDate(date, { dateStyle: "full" })}${datesWithShifts.has(date) ? t("cg.shell.sched.shiftsAvailable") : ""}`}
            className={`flex min-h-14 flex-col items-center justify-center rounded-lg text-xs ${selectedDate === date ? "bg-[#182b54] text-white" : "text-og-ink"}`}
            onClick={() => setSelectedDate(date)}>
            <span>{displayDate(date, { weekday: "short" })}</span>
            <strong className="text-base">{Number(date.slice(-2))}</strong>
            <span aria-hidden="true" className="h-2 text-[9px] leading-none">{datesWithShifts.has(date) ? "●" : ""}</span>
          </button>)}
        </div>
        <div className="flex items-center justify-between px-3 pb-2">
          <button type="button" className="min-h-11 px-2 text-sm font-semibold text-og-link underline" onClick={() => setSelectedDate(today)}>{t("cg.shell.sched.today")}</button>
          <Link className="inline-flex min-h-11 items-center text-sm font-semibold text-og-link underline" to="/service-verification">{t("cg.shell.sched.openVisitEntry")}</Link>
        </div>
      </section>
      {state.done ? <p role="status" className="text-sm text-emerald-800">{state.done}</p> : null}
      {alertShift ? <AlertShiftStatus shiftId={alertShift} /> : null}
      <PickupDecisions />
      <OpenShiftsSection focusId={alertShift} onPicked={(text) => setState({ busy: false, error: null, done: text })} />
      {shifts.isLoading ? <p className="text-sm text-slate-500">{t("common.loading")}</p> : null}
      {shifts.isError ? <p role="alert" className="text-sm text-red-700">{localizedFailure(shifts.error, t("common.couldNotLoad"), t, language)}</p> : null}
      {shifts.data && visible.length === 0 ? <p className="text-sm text-og-sub">{t("cg.shell.sched.noShifts")}</p> : null}
      <ul className="space-y-1.5">
        {visible.map((s) => (
          <li key={s.shiftId} className="grid grid-cols-[2.75rem_minmax(0,1fr)] gap-2">
            <time dateTime={dateOf(s.startsAt)} className="pt-2 text-center text-og-ink">
              <strong className="block text-lg">{Number(dateOf(s.startsAt).slice(-2))}</strong>
              <span className="text-xs">{displayDate(dateOf(s.startsAt), { weekday: "short" })}</span>
            </time>
            <div className="rounded-lg border border-og-line bg-og-card p-3">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <div className="min-w-0">
                <p className="font-semibold text-slate-950">{time(s.startsAt)}–{time(s.endsAt)}</p>
                <p className="text-sm text-slate-800">{caregiverClientLabel(s.clientName, s.clientCode, t("cg.shell.sched.client"), sharedForShifts)}{s.serviceName ? ` · ${s.serviceName}` : ""}</p>
              </div>
              <span className="rounded-full bg-og-page px-2 py-1 text-xs font-semibold text-og-ink">
                {t(({ covered: "cg.shell.sched.status.booked", scheduled: "cg.shell.sched.status.scheduled", cancelled: "cg.shell.sched.status.cancelled", completed: "cg.shell.sched.status.completed", called_out: "cg.shell.sched.status.calledOut", needs_coverage: "cg.shell.sched.status.needsCoverage" } as const)[s.coverageState as "covered"] ?? "cg.shell.sched.status.scheduled")}
              </span>
              {s.coverageState === "called_out" ? <p className="text-sm font-semibold text-amber-900">{t("cg.shell.sched.youCalledOut")}</p> : null}
              {!s.canCallOut && s.coverageState !== "called_out" ? <p className="basis-full text-sm text-slate-700" data-testid="contact-office-note">{t("cg.shell.sched.contactOffice")}</p> : null}
              {s.canCallOut && open !== s.shiftId ? (
                <button type="button" className="inline-flex min-h-11 items-center rounded-lg border border-slate-300 bg-og-card px-4 text-sm font-medium text-slate-900 hover:bg-slate-50" onClick={() => { setOpen(s.shiftId); setState({ busy: false, error: null, done: null }); }}>{t("cg.shell.sched.cantMakeIt")}</button>
              ) : null}
            </div>
            {open === s.shiftId ? (
              <form onSubmit={(e) => { e.preventDefault(); void callOut(s.shiftId); }} className="mt-2 space-y-2">
                <label htmlFor={`co-${s.shiftId.slice(0, 8)}`} className="block text-sm font-medium text-slate-700">{t("cg.shell.sched.whyCant")}</label>
                <input id={`co-${s.shiftId.slice(0, 8)}`} value={reason} maxLength={500} onChange={(e) => { setReason(e.target.value); key.current = newIdempotencyKey(); }} className={inputClass} />
                {state.error ? <p role="alert" className="text-sm text-red-700">{state.error}</p> : null}
                <div className="flex items-center gap-3"><Button type="submit" className="min-h-11" disabled={state.busy}>{t("cg.shell.sched.tellOffice")}</Button><button type="button" className="inline-flex min-h-11 items-center text-sm underline" onClick={() => setOpen(null)}>{t("cg.shell.sched.keepShift")}</button></div>
              </form>
            ) : null}
            </div>
          </li>
        ))}
      </ul>
      <RecordCareLink es={language === "es"} />
    </div>
  );
}

function RecordCareLink({ es }: { es: boolean }) {
  const { activeOrganizationId } = useOrganization();
  const { available } = useServiceDeliveryAvailable(!!activeOrganizationId);
  if (!available) return null;
  return <p className="text-sm"><Link to="/record-care" className="underline">{es ? "Registrar la atención que di" : "Record care I delivered"}</Link></p>;
}
