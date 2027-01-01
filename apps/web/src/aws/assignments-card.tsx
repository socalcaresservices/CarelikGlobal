import { RecordOffice } from "./record-office";
import { useQueryClient } from "@tanstack/react-query";
import { nameWithCode } from "./name-label";
import { useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Button } from "@carelik/ui";
import { newIdempotencyKey } from "@/lib/sv-backend";
import { useOrganization } from "@/providers/organization-provider";
import { useAwsApi } from "./aws-workspace";
import { useAssignments } from "./assignments-data";
import { useCaregivers } from "./care-team-admin";
import { clientName, useClients, useServices } from "./client-admin";
import { formatDateOnly } from "@/lib/service-verification";
import { useQuery } from "@tanstack/react-query";
import { useAgencyClock } from "./agency-clock";
import { useOfficeAccess } from "./office-access-data";
import { useOffices, usePeopleFacets } from "./offices-data";
import { useServiceColor } from "./service-color-data";
import { ServiceSwatch } from "./service-color";
import { describePattern, type SeriesRow } from "./recurring-format";
import { clockRange, weekdayList } from "./schedule-words";
import { addDays, stateOfShift } from "./schedule-model";
import type { Shift } from "./schedule-page";
import { weekStartOf } from "./workforce-model";
import { cardClass, rowButton } from "./profile-ui";
import { InfoTip } from "./ui/info-tip";
import { CaregiverPicker } from "./caregiver-picker";
import { confirmLeave, saveFailed, useUnsavedChanges } from "./unsaved-changes";
import { UnsavedNote } from "./unsaved-changes-ui";

/**
 * Assignments (0024): which caregiver may serve which client for which
 * service, by date. Shown on the client page (pick a caregiver) and on the
 * caregiver page (pick a client). Every rule is enforced again by the server.
 */
export interface Assignment {
  assignmentId: string;
  caregiverRecordId: string | null;
  caregiverCode: string | null;
  caregiverName: string | null;
  clientId: string;
  clientCode: string;
  clientName: string | null;
  duplicateName?: boolean;
  caregiverDuplicateName?: boolean;
  serviceId: string;
  serviceCode: string;
  serviceName: string;
  effectiveStart: string;
  effectiveEnd: string | null;
  state: "current" | "upcoming" | "ended";
  hasAuthorization: boolean;
  /** False while the caregiver has no sign-in or is not ready/active yet (planned). */
  grantsAccess?: boolean;
  /** 0030: the caregiver's family relationship to THIS client; null = not recorded. */
  familyRelationship?: FamilyRelationship | null;
}
type FamilyRelationship = "none" | "parent" | "spouse_partner" | "child" | "sibling" | "grandparent" | "grandchild" | "other_relative";
const RELATIONSHIP_LABEL: Record<FamilyRelationship, string> = {
  none: "Not a family member", parent: "Parent", spouse_partner: "Spouse or partner", child: "Child", sibling: "Sibling",
  grandparent: "Grandparent", grandchild: "Grandchild", other_relative: "Other relative",
};

function RelationshipField({ a, canManage }: { a: Assignment; canManage: boolean }) {
  const api = useAwsApi();
  const refresh = useRefreshAssignments();
  const { activeOrganizationId } = useOrganization();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const id = `rel-${a.assignmentId.slice(0, 8)}`;
  const current = a.familyRelationship ?? "";
  if (!canManage) return <p className="mt-1 text-sm text-slate-700">Family relationship: {a.familyRelationship ? RELATIONSHIP_LABEL[a.familyRelationship] : "not recorded"}</p>;
  async function change(value: string) {
    setBusy(true); setError(null);
    try {
      await api.post(`/v1/assignments/${encodeURIComponent(a.assignmentId)}/family-relationship`, { organizationId: activeOrganizationId, relationship: value || null },
        { idempotencyKey: newIdempotencyKey() });
      await refresh();
    } catch (cause) { setError(saveFailed(cause)); } finally { setBusy(false); }
  }
  return (
    <div className="mt-2">
      <label htmlFor={id} className="block text-xs font-medium text-slate-600">Family relationship to this client</label>
      <select id={id} value={current} disabled={busy} onChange={(e) => void change(e.target.value)} className={inputClass}>
        <option value="">Not recorded</option>
        {(Object.keys(RELATIONSHIP_LABEL) as FamilyRelationship[]).map((k) => <option key={k} value={k}>{RELATIONSHIP_LABEL[k]}</option>)}
      </select>
      {error ? <p role="alert" className="mt-1 text-sm text-red-700">{error}</p> : null}
    </div>
  );
}

const ASSIGN_FORM = "assignment-form";
const inputClass = "mt-1 block w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm";
const fmtDate = (d: string) => formatDateOnly(d);
const STATE_LABEL = { current: "Current", upcoming: "Starts later", ended: "Ended" } as const;
const STATE_BADGE = { current: "bg-emerald-100 text-emerald-900", upcoming: "bg-sky-100 text-sky-900", ended: "bg-slate-200 text-slate-800" } as const;

function useAgencyToday() {
  const { activeOrganization } = useOrganization();
  const tz = (activeOrganization as { timezone?: string } | null)?.timezone || "America/Los_Angeles";
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date());
}

function useRefreshAssignments() {
  const queryClient = useQueryClient();
  return async () => {
    for (const k of ["aws-assignments", "aws-caregivers", "aws-clients"]) await queryClient.invalidateQueries({ queryKey: [k] });
  };
}

type Added = { covered: boolean; grantsAccess: boolean };

/** Unassigned with today as the last day: the caregiver keeps access until the day ends, but the office has finished with it, so it leaves the current list (Owner, 2026-12-31). */
const endsToday = (a: Assignment, today: string) => a.state === "current" && !!a.effectiveEnd && a.effectiveEnd <= today;
const ENDS_TODAY_TEXT = "Unassigned. The caregiver keeps access until the end of today.";

function AddAssignmentForm({ clientId, caregiverRecordId, onDone }: { clientId?: string | undefined; caregiverRecordId?: string | undefined; onDone: (added: Added) => void }) {
  const api = useAwsApi();
  const refresh = useRefreshAssignments();
  const today = useAgencyToday();
  const { activeOrganizationId } = useOrganization();
  const caregivers = useCaregivers();
  const clients = useClients();
  const services = useServices();
  const [pick, setPick] = useState("");
  const [service, setService] = useState("");
  const [start, setStart] = useState(today);
  const [end, setEnd] = useState("");
  const [state, setState] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const key = useRef(newIdempotencyKey());
  const touch = () => { key.current = newIdempotencyKey(); };
  const pickingCaregiver = !caregiverRecordId;
  const dirty = pick !== "" || service !== "" || end !== "" || start !== today;
  useUnsavedChanges(dirty, ASSIGN_FORM);
  const eligibleCaregivers = (caregivers.data ?? []).filter((c) => c.status !== "inactive");
  async function submit() {
    if (!pick) return setState({ busy: false, error: pickingCaregiver ? "Choose the caregiver." : "Choose the client." });
    if (!service) return setState({ busy: false, error: "Choose the service." });
    if (!start) return setState({ busy: false, error: "Enter the start date." });
    if (end && end < start) return setState({ busy: false, error: "The end date cannot be before the start date." });
    setState({ busy: true, error: null });
    try {
      const r = await api.post<{ assignment: { assignmentId: string; hasAuthorization: boolean; grantsAccess?: boolean } }>("/v1/assignments", {
        organizationId: activeOrganizationId,
        caregiverRecordId: caregiverRecordId ?? pick,
        clientId: clientId ?? pick,
        serviceId: service, effectiveStart: start, effectiveEnd: end || null,
      }, { idempotencyKey: key.current });
      key.current = newIdempotencyKey();
      await refresh();
      setState({ busy: false, error: null });
      onDone({ covered: r.assignment.hasAuthorization, grantsAccess: r.assignment.grantsAccess !== false });
    } catch (cause) {
      setState({ busy: false, error: saveFailed(cause) });
    }
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); void submit(); }} className="mt-2 grid gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 sm:grid-cols-2">
      {pickingCaregiver ? (
        <div className="sm:col-span-2">
          <CaregiverPicker id="asg-caregiver" label="Caregiver" className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm" value={pick} placeholder="Choose a caregiver"
            onChange={(v) => { setPick(v); touch(); }} caregivers={eligibleCaregivers}
            suffix={(c) => (!c.hasSignIn ? " — planned: no sign-in yet" : c.status === "onboarding" ? " — planned: still onboarding" : "")} />
        </div>
      ) : (
        <div className="sm:col-span-2">
          <label htmlFor="asg-client" className="block text-sm font-medium text-slate-700">Client</label>
          <select id="asg-client" value={pick} onChange={(e) => { setPick(e.target.value); touch(); }} className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm">
            <option value="">Choose a client</option>
            {(clients.data ?? []).filter((c) => c.status === "active").map((c) => (
              <option key={c.clientId} value={c.clientId}>{nameWithCode(clientName(c), c.clientCode, c.duplicateName)}</option>
            ))}
          </select>
        </div>
      )}
      <div className="sm:col-span-2">
        <label htmlFor="asg-service" className="block text-sm font-medium text-slate-700">Service</label>
        <select id="asg-service" value={service} onChange={(e) => { setService(e.target.value); touch(); }} className="mt-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm">
          <option value="">Choose a service</option>
          {(services.data ?? []).filter((s) => s.isActive).map((s) => <option key={s.serviceId} value={s.serviceId}>{s.name} ({s.code})</option>)}
        </select>
      </div>
      <div><label htmlFor="asg-start" className="block text-sm font-medium text-slate-700">First day</label><input id="asg-start" type="date" value={start} onChange={(e) => { setStart(e.target.value); touch(); }} className={inputClass} /></div>
      <div><label htmlFor="asg-end" className="block text-sm font-medium text-slate-700">Last day (optional)</label><input id="asg-end" type="date" value={end} min={start} onChange={(e) => { setEnd(e.target.value); touch(); }} className={inputClass} /></div>
      {state.error ? <p role="alert" className="text-sm text-red-700 sm:col-span-2">{state.error}</p> : null}
      <div className="flex flex-wrap items-center gap-2 sm:col-span-2"><Button type="submit" disabled={state.busy || !dirty}>{state.busy ? "Saving..." : "Assign"}</Button><UnsavedNote show={dirty && !state.busy} /></div>
    </form>
  );
}

function EndForm({ a, onDone }: { a: Assignment; onDone: (text: string) => void }) {
  const api = useAwsApi();
  const refresh = useRefreshAssignments();
  const today = useAgencyToday();
  const { activeOrganizationId } = useOrganization();
  const upcoming = a.state === "upcoming";
  const [last, setLast] = useState(today);
  const [reason, setReason] = useState("");
  const [state, setState] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const key = useRef(newIdempotencyKey());
  const id = `end-${a.assignmentId.slice(0, 8)}`;
  const dirty = reason !== "" || last !== today;
  useUnsavedChanges(dirty, ASSIGN_FORM);
  async function submit() {
    if (reason.trim().length < 3) return setState({ busy: false, error: "Give a reason." });
    if (!upcoming && !last) return setState({ busy: false, error: "Enter the last day." });
    setState({ busy: true, error: null });
    try {
      const r = await api.post<{ outcome: string }>(`/v1/assignments/${encodeURIComponent(a.assignmentId)}/end`,
        { organizationId: activeOrganizationId, lastDay: upcoming ? null : last, reason: reason.trim() }, { idempotencyKey: key.current });
      key.current = newIdempotencyKey();
      await refresh();
      onDone(`Changes saved. ${r.outcome === "cancelled" ? "Assignment cancelled." : r.outcome === "ended" ? "Unassigned. Access has stopped." : last <= today ? "Unassigned. The caregiver keeps access until the end of today; it is now under ended assignments." : `Unassigned after ${fmtDate(last)}. It stays in this list until then.`}`);
    } catch (cause) {
      setState({ busy: false, error: saveFailed(cause) });
    }
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); void submit(); }} className="mt-2 grid gap-2 sm:grid-cols-2">
      {upcoming ? <p className="text-sm text-slate-700 sm:col-span-2">This assignment has not started, so it will be cancelled.</p> : (
        <div><label htmlFor={`${id}-last`} className="block text-xs font-medium text-slate-600">Last day of work</label><input id={`${id}-last`} type="date" value={last} min={a.effectiveStart} onChange={(e) => { setLast(e.target.value); key.current = newIdempotencyKey(); }} className={inputClass} /></div>
      )}
      <div className={upcoming ? "sm:col-span-2" : ""}><label htmlFor={`${id}-reason`} className="block text-xs font-medium text-slate-600">Reason for unassigning</label><input id={`${id}-reason`} value={reason} maxLength={500} onChange={(e) => { setReason(e.target.value); key.current = newIdempotencyKey(); }} className={inputClass} /></div>
      {state.error ? <p role="alert" className="text-sm text-red-700 sm:col-span-2">{state.error}</p> : null}
      <div className="flex flex-wrap items-center gap-2 sm:col-span-2"><Button type="submit" variant="secondary" disabled={state.busy || !dirty}>{state.busy ? "Saving..." : upcoming ? "Cancel assignment" : "Unassign"}</Button><UnsavedNote show={dirty && !state.busy} /></div>
    </form>
  );
}

/** Reassign: the client and service move to another caregiver in one step. The new assignment is saved first, so the client is never left without one. */
function ReassignForm({ a, onDone }: { a: Assignment; onDone: (text: string) => void }) {
  const api = useAwsApi();
  const refresh = useRefreshAssignments();
  const today = useAgencyToday();
  const { activeOrganizationId } = useOrganization();
  const caregivers = useCaregivers();
  const [pick, setPick] = useState("");
  const [first, setFirst] = useState(today);
  const [reason, setReason] = useState("");
  const [state, setState] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const [assigned, setAssigned] = useState(false);   // the new assignment is saved; only the unassign is left to retry
  const keys = useRef({ add: newIdempotencyKey(), end: newIdempotencyKey() });
  const touch = () => { if (!assigned) keys.current = { add: newIdempotencyKey(), end: newIdempotencyKey() }; };
  const id = `re-${a.assignmentId.slice(0, 8)}`;
  const dirty = pick !== "" || reason !== "" || first !== today;
  useUnsavedChanges(dirty, ASSIGN_FORM);
  const others = (caregivers.data ?? []).filter((c) => c.status !== "inactive" && c.caregiverRecordId !== a.caregiverRecordId);
  const upcoming = a.state === "upcoming";
  async function submit() {
    if (!pick) return setState({ busy: false, error: "Choose the caregiver who takes over." });
    if (!first) return setState({ busy: false, error: "Enter the first day for the new caregiver." });
    if (reason.trim().length < 3) return setState({ busy: false, error: "Give a reason." });
    setState({ busy: true, error: null });
    // The current caregiver's last day is the day before the new one starts (or the same day, when this assignment only started then).
    const before = addDays(first, -1);
    const last = before >= a.effectiveStart ? before : first;
    try {
      if (!assigned) {
        await api.post("/v1/assignments", { organizationId: activeOrganizationId, caregiverRecordId: pick, clientId: a.clientId, serviceId: a.serviceId, effectiveStart: first, effectiveEnd: null }, { idempotencyKey: keys.current.add });
        setAssigned(true);
      }
    } catch (cause) { return setState({ busy: false, error: saveFailed(cause) }); }
    try {
      await api.post(`/v1/assignments/${encodeURIComponent(a.assignmentId)}/end`, { organizationId: activeOrganizationId, lastDay: upcoming ? null : last, reason: reason.trim() }, { idempotencyKey: keys.current.end });
      await refresh();
      onDone(`Changes saved. Reassigned from ${fmtDate(first)}.${upcoming ? "" : last <= today ? " The earlier caregiver is under ended assignments." : ` The earlier caregiver stays until ${fmtDate(last)}.`}`);
    } catch (cause) {
      await refresh();
      setState({ busy: false, error: `The new caregiver is assigned, but the earlier one was not unassigned. Choose Reassign again to finish. ${saveFailed(cause)}` });
    }
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); void submit(); }} className="mt-2 grid gap-2 sm:grid-cols-2" aria-label="Reassign client">
      <div className="sm:col-span-2">
        <CaregiverPicker id={`${id}-who`} label="Caregiver who takes over" className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm" value={pick} placeholder="Choose a caregiver"
          onChange={(v) => { setPick(v); touch(); }} caregivers={others}
          suffix={(c) => (!c.hasSignIn ? " — planned: no sign-in yet" : c.status === "onboarding" ? " — planned: still onboarding" : "")} />
      </div>
      <div><label htmlFor={`${id}-first`} className="block text-xs font-medium text-slate-600">First day for the new caregiver</label><input id={`${id}-first`} type="date" value={first} min={a.effectiveStart} disabled={assigned} onChange={(e) => { setFirst(e.target.value); touch(); }} className={inputClass} /></div>
      <div><label htmlFor={`${id}-reason`} className="block text-xs font-medium text-slate-600">Reason for reassigning</label><input id={`${id}-reason`} value={reason} maxLength={500} onChange={(e) => { setReason(e.target.value); touch(); }} className={inputClass} /></div>
      <p className="flex items-center gap-1.5 text-xs text-slate-600 sm:col-span-2">{a.serviceName} ({a.serviceCode})<InfoTip label="About reassigning">Past visits, billing and payroll stay with the earlier caregiver. Shifts already scheduled are not moved: review them on the Schedule.</InfoTip></p>
      {state.error ? <p role="alert" className="text-sm text-red-700 sm:col-span-2">{state.error}</p> : null}
      <div className="flex flex-wrap items-center gap-2 sm:col-span-2"><Button type="submit" variant="secondary" disabled={state.busy || !dirty}>{state.busy ? "Saving..." : "Reassign"}</Button><UnsavedNote show={dirty && !state.busy} /></div>
    </form>
  );
}

/** Unassign and Reassign as two visible, separate actions (Owner, 2026-12-31). The relationship keeps its own control. */
function AssignmentActions({ a, mode, onMode }: { a: Assignment; mode: "end" | "reassign" | null; onMode: (m: "end" | "reassign" | null) => void }) {
  const cls = "inline-flex min-h-[28px] items-center whitespace-nowrap rounded-md border border-slate-300 bg-white px-2 text-xs font-medium text-slate-800 hover:bg-slate-50 [@media(pointer:coarse)]:min-h-[44px]";
  const flip = (m: "end" | "reassign") => confirmLeave(() => onMode(mode === m ? null : m), ASSIGN_FORM);
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <button type="button" className={cls} aria-expanded={mode === "reassign"} onClick={() => flip("reassign")}>{mode === "reassign" ? "Close" : "Reassign"}</button>
      <button type="button" className={cls} aria-expanded={mode === "end"} onClick={() => flip("end")}>{mode === "end" ? "Close" : a.state === "upcoming" ? "Cancel" : "Unassign"}</button>
    </span>
  );
}

function AssignmentRow({ a, side, canManage, onDone }: { a: Assignment; side: "client" | "caregiver"; canManage: boolean; onDone?: (text: string) => void }) {
  const [mode, setMode] = useState<"end" | "reassign" | null>(null);
  const today = useAgencyToday();
  const closing = endsToday(a, today);
  const who = side === "client"
    ? (a.caregiverRecordId ? <Link className="underline" to={`/care-team/${a.caregiverRecordId}`}>{nameWithCode(a.caregiverName, a.caregiverCode, a.caregiverDuplicateName)}</Link> : "Caregiver record not found")
    : <><Link className="underline" to={`/clients/${a.clientId}`}>{nameWithCode(a.clientName, a.clientCode, a.duplicateName)}</Link><RecordOffice clientId={a.clientId} /></>;
  const noAuth = a.state !== "ended" && !a.hasAuthorization;
  const planned = a.state !== "ended" && a.grantsAccess === false;
  const noAuthText = "No current authorization covers this client and service. Add one or visits are refused.";
  const plannedText = "Planned: no access yet. It starts once the caregiver has signed in and is Approved or Active.";
  return (
    <li className="px-2 py-1">
      {/* One line: who, service and dates, state, exception chips, and the relationship/end control at the right. The full sentences stay in the page (screen readers, hover title). */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
        <p className="max-w-[16rem] truncate font-semibold text-slate-950">{who}</p>
        <span className="whitespace-nowrap text-sm text-slate-800">{a.serviceName} ({a.serviceCode}) · from {fmtDate(a.effectiveStart)}{a.effectiveEnd ? ` to ${fmtDate(a.effectiveEnd)}` : ""}</span>
        {closing
          ? <span title={ENDS_TODAY_TEXT} className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${STATE_BADGE.ended}`}>Ends today<span className="sr-only">. {ENDS_TODAY_TEXT}</span></span>
          : <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${STATE_BADGE[a.state]}`}>{STATE_LABEL[a.state]}</span>}
        {planned ? <span title={plannedText} className="whitespace-nowrap rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900"><span aria-hidden="true">⚠ </span>No access yet<span className="sr-only">. {plannedText}</span></span> : null}
        {noAuth ? <span title={noAuthText} className="whitespace-nowrap rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-800"><span aria-hidden="true">⚠ </span>No authorization<span className="sr-only">. {noAuthText}</span></span> : null}
        {a.state !== "ended" && !closing ? (
          <span className="ml-auto inline-flex flex-wrap items-center gap-2">
            {canManage ? <AssignmentActions a={a} mode={mode} onMode={setMode} /> : null}
            <details className="text-sm">
              <summary className="inline-flex min-h-[28px] cursor-pointer items-center whitespace-nowrap text-xs font-medium text-slate-800 underline [@media(pointer:coarse)]:min-h-[44px]">Relationship</summary>
              <RelationshipField a={a} canManage={canManage} />
            </details>
          </span>
        ) : null}
      </div>
      {mode === "end" ? <EndForm a={a} onDone={(t) => { setMode(null); onDone?.(t); }} /> : null}
      {mode === "reassign" ? <ReassignForm a={a} onDone={(t) => { setMode(null); onDone?.(t); }} /> : null}
    </li>
  );
}

export function AssignmentsCard({ clientId }: { clientId: string }) {
  const { hasPermission } = useOrganization();
  const canManage = hasPermission("assignments.manage");
  const side = "client";
  const assignments = useAssignments({ clientId });
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState<Added | null>(null);
  const [endedText, setEndedText] = useState<string | null>(null);
  const [showEnded, setShowEnded] = useState(false);
  const today = useAgencyToday();
  const all = assignments.data ?? [];
  const open = all.filter((a) => a.state !== "ended" && !endsToday(a, today));
  const ended = all.filter((a) => a.state === "ended" || endsToday(a, today));
  return (
    <div>
      <div className="flex flex-wrap items-center gap-1.5">
          <h3 className="text-sm font-semibold text-slate-950">Caregivers assigned</h3>
          <InfoTip label="About assignments">An assignment lets the caregiver see this client and verify visits for that service between its first and last day. You can plan one before the caregiver signs in; it gives no access until they have signed in and are Approved or Active.</InfoTip>
        {canManage ? <Button type="button" variant="secondary" className="ml-auto min-h-[28px] px-3 py-0.5 text-sm [@media(pointer:coarse)]:min-h-[44px]" onClick={() => confirmLeave(() => { setAdding((x) => !x); setAdded(null); setEndedText(null); }, ASSIGN_FORM)} aria-expanded={adding}>{adding ? "Close" : "Assign"}</Button> : null}
      </div>
      {adding ? <AddAssignmentForm clientId={clientId} onDone={(result) => { setAdding(false); setAdded(result); }} /> : null}
      {added !== null ? (
        <p role="status" className={`mt-2 text-sm ${added.covered ? "text-emerald-800" : "font-semibold text-red-700"}`}>
          {added.grantsAccess ? "Changes saved. Assigned." : "Changes saved. Planned. Access starts once the caregiver has signed in and is Approved or Active."}
          {added.covered ? "" : " No current authorization covers it; visits will be refused until one is added."}
        </p>
      ) : null}
      {endedText ? <p role="status" className="mt-2 text-sm text-emerald-800">{endedText}</p> : null}
      {assignments.isLoading ? <p className="mt-2 text-sm text-slate-500">Loading…</p> : null}
      {assignments.isError ? <p role="alert" className="mt-2 text-sm text-red-700">{(assignments.error as Error).message}</p> : null}
      {assignments.data && open.length === 0 ? <p className="mt-1 text-sm text-slate-600">No current or upcoming assignments.</p> : null}
      <ul className="mt-2 divide-y divide-slate-200 rounded-md border border-slate-200 bg-og-card">{open.map((a) => <AssignmentRow key={a.assignmentId} a={a} side={side} canManage={canManage} onDone={(t) => { setEndedText(t); setAdded(null); }} />)}</ul>
      {ended.length > 0 ? (
        <div className="mt-2">
          <button type="button" className="min-h-[28px] text-sm text-slate-700 underline [@media(pointer:coarse)]:min-h-[44px]" aria-expanded={showEnded} onClick={() => setShowEnded((x) => !x)}>
            {showEnded ? "Hide" : "Show"} ended assignments ({ended.length})
          </button>
          {showEnded ? <ul className="mt-2 divide-y divide-slate-200 rounded-md border border-slate-200 bg-og-card">{ended.map((a) => <AssignmentRow key={a.assignmentId} a={a} side={side} canManage={false} />)}</ul> : null}
        </div>
      ) : null}
    </div>
  );
}

const minutesOf = (x: Shift) => x.scheduledMinutes ?? Math.max(0, Math.round((Date.parse(x.endsAt) - Date.parse(x.startsAt)) / 60000));
const sameService = (a: Assignment, x: { clientId: string; serviceId?: string | null; serviceName: string | null }) =>
  x.clientId === a.clientId && (x.serviceId ? x.serviceId === a.serviceId : x.serviceName === a.serviceName);
const dayDate = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "2-digit", day: "2-digit", year: "numeric", timeZone: "UTC" });
const CELL = "px-[18px] py-2.5 align-middle max-md:grid max-md:grid-cols-[126px_minmax(0,1fr)] max-md:gap-x-2.5 max-md:px-0 max-md:py-1 max-md:before:text-[13px] max-md:before:text-og-sub max-md:before:content-[attr(data-l)]";

/**
 * Current assignments on a caregiver's profile (mockup C5): client, service, weekly schedule, next visit, and the office only when the caregiver has more than one.
 * Weekly hours are this week's scheduled shifts across every service and office. Reads existing assignment, series and shift routes; changes use the same forms as before.
 */
export function CurrentAssignments({ caregiverRecordId }: { caregiverRecordId: string }) {
  const api = useAwsApi();
  const { activeOrganizationId, hasPermission } = useOrganization();
  const canManage = hasPermission("assignments.manage");
  const canSchedule = hasPermission("shifts.manage") || hasPermission("visits.manage");
  const assignments = useAssignments({ caregiverRecordId });
  const { today } = useAgencyClock();
  const limited = useOfficeAccess()?.limited === true;
  const { offices, available } = useOffices();
  const facets = usePeopleFacets(available);
  const colorOf = useServiceColor();
  const from = weekStartOf(today), weekEnd = addDays(from, 6), to = addDays(today, 42);
  const shifts = useQuery({
    queryKey: ["aws-shifts", activeOrganizationId, from, to],
    queryFn: async () => (await api.get<{ shifts: Shift[] }>("/v1/shifts", { organizationId: activeOrganizationId, from, to })).shifts,
    enabled: !!activeOrganizationId && canSchedule,
  });
  const series = useQuery({
    queryKey: ["aws-shift-series", activeOrganizationId],
    queryFn: async () => (await api.get<{ series: SeriesRow[] }>("/v1/shift-series", { organizationId: activeOrganizationId })).series,
    enabled: !!activeOrganizationId && canSchedule, retry: false,
  });
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState<Added | null>(null);
  const [endedText, setEndedText] = useState<string | null>(null);
  const [showEnded, setShowEnded] = useState(false);
  const all = assignments.data ?? [];
  const open = all.filter((a) => a.state !== "ended" && !endsToday(a, today));
  const ended = all.filter((a) => a.state === "ended" || endsToday(a, today));
  const mine = shifts.data?.filter((x) => x.caregiverRecordId === caregiverRecordId && stateOfShift(x) !== "cancelled") ?? null;
  const weekMinutes = mine?.filter((x) => x.localDate >= from && x.localDate <= weekEnd).reduce((n, x) => n + minutesOf(x), 0) ?? null;
  const showOffice = facets.ready && (facets.caregiverOffices.get(caregiverRecordId)?.length ?? 0) > 1;
  const officeOf = (a: Assignment) => offices.find((o) => o.officeId === facets.clientOffices.get(a.clientId)?.[0])?.name ?? "Not set";
  const unknown = (q: { isLoading: boolean; isError: boolean }) => (!canSchedule ? "Not visible to your role" : q.isError ? "Could not be loaded" : "Loading…");
  const weekly = (a: Assignment) => {
    if (!series.data) return unknown(series);
    const rows = series.data.filter((x) => x.caregiverRecordId === caregiverRecordId && x.status === "active" && sameService(a, x) && (!x.endsOn || x.endsOn >= today));
    if (rows.length === 0) return "No repeating schedule";
    return rows.map((x) => <span key={x.seriesId} className="block">{[`${weekdayList(x.weekdays)} · ${clockRange(x.startTime, x.endTime)}`, describePattern(x.pattern)].filter(Boolean).join(" · ")}</span>);
  };
  const next = (a: Assignment) => {
    if (!mine) return unknown(shifts);
    const hit = mine.filter((x) => sameService(a, x) && Date.parse(x.endsAt) > Date.now()).sort((x, y) => x.startsAt.localeCompare(y.startsAt))[0];
    return hit ? dayDate(hit.localDate) : "None scheduled";
  };
  const chip = "mr-1 inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold";
  return (
    <section aria-label="Current assignments" className={cardClass}>
      <div className="flex min-h-[58px] flex-wrap items-center gap-x-3 gap-y-2 border-b border-og-line px-[18px] py-2.5 max-md:px-3.5">
        <div className="flex items-center gap-1.5">
          <h2 className="text-[15px] font-bold">Current assignments</h2>
          <InfoTip label="About assignments">An assignment lets the caregiver see this person&apos;s clients and verify visits for that service between its first and last day. It gives no access until they have signed in and are Approved or Active.</InfoTip>
        </div>
        {weekMinutes === null ? null : <p className="min-w-0 flex-1 text-[13px] text-og-sub" data-testid="week-hours">{Math.round(weekMinutes / 6) / 10} scheduled hours this week, {limited ? "your offices" : "all services and offices"}</p>}
        <div className="ml-auto flex flex-wrap gap-2">
          {canManage ? <button type="button" className={rowButton} aria-expanded={adding} onClick={() => confirmLeave(() => { setAdding((x) => !x); setAdded(null); setEndedText(null); }, ASSIGN_FORM)}>{adding ? "Close" : "Assign"}</button> : null}
          {canSchedule ? <Link to="/schedule" className={rowButton}>Open schedule</Link> : null}
        </div>
      </div>
      <div className="px-[18px] empty:hidden max-md:px-3.5">
        {adding ? <AddAssignmentForm caregiverRecordId={caregiverRecordId} onDone={(result) => { setAdding(false); setAdded(result); }} /> : null}
        {added !== null ? (
          <p role="status" className={`my-2 text-sm ${added.covered ? "text-emerald-800" : "font-semibold text-red-700"}`}>
            {added.grantsAccess ? "Changes saved. Assigned." : "Changes saved. Planned. Access starts once the caregiver has signed in and is Approved or Active."}
            {added.covered ? "" : " No current authorization covers it; visits will be refused until one is added."}
          </p>
        ) : null}
        {endedText ? <p role="status" className="my-2 text-sm text-emerald-800">{endedText}</p> : null}
        {assignments.isLoading ? <p className="py-2 text-sm text-slate-500">Loading…</p> : null}
        {assignments.isError ? <p role="alert" className="py-2 text-sm text-red-700">{(assignments.error as Error).message}</p> : null}
        {assignments.data && open.length === 0 ? <p className="py-2 text-sm text-slate-600">No current or upcoming assignments.</p> : null}
      </div>
      {open.length > 0 ? (
        <table role="table" aria-label="Current assignments" className="w-full border-collapse text-left text-sm max-md:block">
          <thead role="rowgroup" className="max-md:sr-only">
            <tr role="row" className="border-b border-og-line">
              {["Client", "Service", "Weekly schedule", "Next visit", ...(showOffice ? ["Office"] : [])].map((h) => <th key={h} role="columnheader" scope="col" className="px-[18px] py-2 text-xs font-semibold text-og-sub">{h}</th>)}
            </tr>
          </thead>
          <tbody role="rowgroup" className="max-md:block">
            {open.map((a) => <CaregiverAssignmentRow key={a.assignmentId} a={a} canManage={canManage} onDone={(t) => { setEndedText(t); setAdded(null); }}
              cells={[["Service", <span key="s" className="inline-flex items-center"><ServiceSwatch color={colorOf(a.serviceId)} />{a.serviceName}</span>], ["Weekly schedule", weekly(a)], ["Next visit", next(a)], ...(showOffice ? [["Office", officeOf(a)] as const] : [])]} chip={chip} />)}
          </tbody>
        </table>
      ) : null}
      {ended.length > 0 ? (
        <div className="border-t border-og-line px-[18px] py-1 max-md:px-3.5">
          <button type="button" className="min-h-[28px] text-sm text-slate-700 underline [@media(pointer:coarse)]:min-h-[44px]" aria-expanded={showEnded} onClick={() => setShowEnded((x) => !x)}>
            {showEnded ? "Hide" : "Show"} ended assignments ({ended.length})
          </button>
          {showEnded ? <ul className="mb-2 divide-y divide-slate-200 rounded-md border border-slate-200 bg-og-card">{ended.map((a) => <AssignmentRow key={a.assignmentId} a={a} side="caregiver" canManage={false} />)}</ul> : null}
        </div>
      ) : null}
    </section>
  );
}

function CaregiverAssignmentRow({ a, canManage, onDone, cells, chip }: { a: Assignment; canManage: boolean; onDone: (text: string) => void; cells: ReadonlyArray<readonly [string, ReactNode]>; chip: string }) {
  const [mode, setMode] = useState<"end" | "reassign" | null>(null);
  const noAuthText = "No current authorization covers this client and service. Add one or visits are refused.";
  const plannedText = "Planned: no access yet. It starts once the caregiver has signed in and is Approved or Active.";
  return (
    <tr role="row" className="border-b border-og-line align-middle last:border-0 max-md:block max-md:px-3.5 max-md:py-2.5">
      <th role="rowheader" scope="row" className="px-[18px] py-2.5 align-middle font-semibold max-md:block max-md:p-0 max-md:pb-1 max-md:text-[15px]">
        <Link className="hover:underline" to={`/clients/${a.clientId}`}>{nameWithCode(a.clientName, a.clientCode, a.duplicateName)}</Link><RecordOffice clientId={a.clientId} />
        <div className="font-normal">
          {a.state === "upcoming" ? <span className={`${chip} ${STATE_BADGE.upcoming}`}>Starts {fmtDate(a.effectiveStart)}</span> : null}
          {a.grantsAccess === false ? <span title={plannedText} className={`${chip} bg-amber-100 text-amber-900`}><span aria-hidden="true">⚠ </span>No access yet<span className="sr-only">. {plannedText}</span></span> : null}
          {!a.hasAuthorization ? <span title={noAuthText} className={`${chip} bg-red-100 text-red-800`}><span aria-hidden="true">⚠ </span>No authorization<span className="sr-only">. {noAuthText}</span></span> : null}
          {canManage ? <div className="mt-1"><AssignmentActions a={a} mode={mode} onMode={setMode} /></div> : null}
          {mode === "end" ? <EndForm a={a} onDone={(t) => { setMode(null); onDone(t); }} /> : null}
          {mode === "reassign" ? <ReassignForm a={a} onDone={(t) => { setMode(null); onDone(t); }} /> : null}
          <details className="text-xs">
            <summary className="inline-flex min-h-[24px] cursor-pointer items-center text-og-sub underline [@media(pointer:coarse)]:min-h-[44px]">Relationship</summary>
            <p className="text-og-sub">From {fmtDate(a.effectiveStart)}{a.effectiveEnd ? ` to ${fmtDate(a.effectiveEnd)}` : ""}</p>
            <RelationshipField a={a} canManage={canManage} />
          </details>
        </div>
      </th>
      {cells.map(([l, v]) => <td key={l} role="cell" data-l={l} className={CELL}><div className="min-w-0">{v}</div></td>)}
    </tr>
  );
}
