import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Button, Card } from "@carelik/ui";
import { newIdempotencyKey } from "@/lib/sv-backend";
import { formatDateTime } from "@/lib/service-verification";
import { reportDate } from "../report-format";
import { useOrganization } from "@/providers/organization-provider";
import { useAwsApi } from "../aws-workspace";
import { useReceipts, type Receipt } from "../office-profile-data";
import { WORK_STATUS_LABEL } from "../care-team-admin";
import { OVERRIDE_BADGE_TEXT, type ReadinessItem } from "./readiness-data";
import { NoRestriction, RecordRow, RecordTable, StatusChip, cardClass, linkButton, rowButton } from "../profile-ui";
import { useRequirementNames, useSchedulingHold } from "./readiness-holds";
import { chipFor, dateLine } from "./readiness-chip";
import { OverrideDetails } from "./readiness-override";
import { ShiftExceptions } from "./shift-exception";
import { useReadinessOverrides } from "./readiness-overrides-data";
import { InfoTip } from "../ui/info-tip";
import { HelpLine } from "../ui/help-line";
import { confirmLeave, useUnsavedChanges } from "../unsaved-changes";
import { UnsavedNote } from "../unsaved-changes-ui";

const ROW_FORM = "readiness-row-form";
const EMPTY = { result: "approved", note: "", date: "", email: "", reason: "" };

const message = (cause: unknown, fallback: string) => (cause instanceof Error ? cause.message : fallback);
const inputClass = "mt-0.5 block w-full rounded-lg border border-slate-200 px-2.5 py-2 text-sm";
const btn = linkButton;

function useRefreshReadiness() {
  const qc = useQueryClient();
  return async () => {
    for (const k of ["caregiver-readiness", "caregiver-onboarding", "aws-caregivers", "aws-staff", "aws-accounts", "caregiver-compliance", "compliance-holds", "document-readiness"]) await qc.invalidateQueries({ queryKey: [k] });
  };
}

/** The server's own words, kept under the date when they say more than the status does. */
const extraDetail = (i: ReadinessItem, chip: string) => (i.state !== "met" && i.detail && !["not uploaded", "not recorded", chip.toLowerCase()].includes(i.detail.toLowerCase()) ? i.detail : null);
const Small = ({ children }: { children: ReactNode }) => <p className="text-xs font-normal text-og-sub">{children}</p>;

type Panel = null | "verify" | "training" | "contact" | "extend" | "override" | "details" | "view" | "stop";

function Row({ item, caregiverRecordId, canManage, canCompliance, canExtend = false, newRules = false, hasContact, canOverride = false, backgroundClear = false, blocked = false, approvedForWork = false, receipt }: {
  receipt?: Receipt | undefined; item: ReadinessItem; caregiverRecordId: string; canManage: boolean; canCompliance: boolean; canExtend?: boolean; newRules?: boolean; hasContact: boolean; canOverride?: boolean; backgroundClear?: boolean; blocked?: boolean; approvedForWork?: boolean;
}) {
  const api = useAwsApi();
  const refresh = useRefreshReadiness();
  const { activeOrganizationId, hasPermission } = useOrganization();
  const [panel, setPanel] = useState<Panel>(null);
  const isDoc = item.requirement === "cpr" || item.requirement === "tb";
  const requirementNames = useRequirementNames(isDoc);
  const overrides = useReadinessOverrides(caregiverRecordId, isDoc && canCompliance);   // available only where the release switch is on
  const [state, setState] = useState<{ busy: boolean; error: string | null; done: string | null }>({ busy: false, error: null, done: null });
  const [f, setF] = useState(EMPTY);
  const key = useRef(newIdempotencyKey());
  const base = `/v1/caregivers/${encodeURIComponent(caregiverRecordId)}`;
  const set = (k: keyof typeof f) => (v: string) => { setF((o) => ({ ...o, [k]: v })); key.current = newIdempotencyKey(); };
  // Entries in the open form that would be lost on closing it or leaving the page.
  const dirty = panel !== null && panel !== "view" && panel !== "details" && [f.note, f.date, f.email, f.reason].some((v) => v.trim() !== "");
  useUnsavedChanges(dirty, ROW_FORM);

  async function run(task: () => Promise<unknown>, done: string, failure: string) {
    setState({ busy: true, error: null, done: null });
    try { await task(); await refresh(); key.current = newIdempotencyKey(); setPanel(null); setF(EMPTY); setState({ busy: false, error: null, done }); }
    catch (cause) { setState({ busy: false, error: message(cause, failure), done: null }); }
  }
  const sendLink = () => run(() => api.post(`${base}/signin-link`, { organizationId: activeOrganizationId }), "Sign-in link sent.", "The sign-in link was not sent.");
  const addAndSend = async () => {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim())) return setState({ busy: false, error: "Enter the caregiver's own email address.", done: null });
    await run(async () => {
      await api.post(`${base}/contact`, { organizationId: activeOrganizationId, email: f.email.trim() }, { idempotencyKey: key.current });
      if (!hasContact) await api.post(`${base}/signin-link`, { organizationId: activeOrganizationId });
    }, hasContact ? "Contact email saved." : "Email saved and sign-in link sent.", hasContact ? "The contact email could not be saved." : "The sign-in link was not sent.");
  };
  const toggle = (p: Exclude<Panel, null>) => confirmLeave(() => { setState((s) => ({ ...s, error: null, done: null })); setF(EMPTY); setPanel(panel === p ? null : p); }, ROW_FORM);

  const a = item.nextAction;
  const actions: ReactNode[] = [];
  if (item.requirement === "background") {
    if (a === "verify" && (canManage || canCompliance)) actions.push(<button key="v" type="button" className={btn} aria-expanded={panel === "verify"} onClick={() => toggle("verify")}>{canCompliance ? "Verify" : "Update status"}</button>);
    if (item.state === "met") actions.push(<button key="w" type="button" className={btn} aria-expanded={panel === "view"} onClick={() => toggle("view")}>View</button>);
  }
  if (isDoc && item.state === "met" && hasPermission("documents.read")) actions.push(<Link key="w" to={`/care-team/${caregiverRecordId}?tab=documents`} className={btn}>View</Link>);
  if (item.requirement === "training" && canManage) {
    actions.push(a === "reopen"
      ? <button key="t" type="button" className={btn} aria-expanded={panel === "training"} onClick={() => toggle("training")}>Reopen</button>
      : <button key="t" type="button" className={btn} aria-expanded={panel === "training"} onClick={() => toggle("training")}>Mark done</button>);
  }
  if (item.requirement === "signin" && item.state !== "met" && canManage) {
    if (a === "add_contact") actions.push(<button key="c" type="button" className={btn} aria-expanded={panel === "contact"} onClick={() => toggle("contact")}>Add email</button>);
    else actions.push(<button key="s" type="button" className={btn} disabled={state.busy} onClick={() => void sendLink()}>{state.busy ? "Sending…" : a === "resend_link" ? "Resend sign-in link" : "Send sign-in link"}</button>);
  }
  // An administrator can approve before the first sign-in (0090). The background check is never waived: without it there is no button, only the reason why.
  if (item.requirement === "signin" && item.state !== "met" && canOverride && backgroundClear) {
    actions.push(<button key="o" type="button" className={btn} aria-expanded={panel === "override"} onClick={() => toggle("override")}>Waive first sign-in</button>);
  }
  const waiver = (item.extra as { waiver?: string | null }).waiver;
  const setupGap = (item.requirement === "cpr" || item.requirement === "tb") && /not set up/i.test(item.detail ?? "");
  // R7: an agency setup gap is fixed once, in the header ("Set up CPR and TB"), not per row. Uploading cannot fix it, so no Upload or Extend here.
  if (!setupGap && (item.requirement === "cpr" || item.requirement === "tb") && item.state !== "met") {
    actions.push(<Link key="u" to={`/care-team/${caregiverRecordId}?tab=documents`} className={btn}>Upload</Link>);
    // Before 0170, Extend only moved the grace period of a missing or waiting document. With 0170 it also covers an expired or rejected one.
    const extendable = ["missing", "awaiting_review", ...(newRules ? ["rejected", "expired", "expires_during"] : [])];
    if (newRules && item.extra.issueStatus !== "awaiting_review" && waiver !== "received") actions.push(<button key="r" type="button" className={btn} disabled={state.busy} onClick={() => void run(() => api.post(`${base}/cpr-tb/received`, { organizationId: activeOrganizationId, requirement: item.requirement }, { idempotencyKey: key.current }), "Marked received. Upload is still needed.", "Not marked received.")}>Mark received</button>);
    // With 0170 the server says whether this person may move the date (a Manager only with the Owner's delegation).
    if (canExtend && item.extra.canExtend !== false && (!item.extra.issueStatus || extendable.includes(item.extra.issueStatus))) actions.push(<button key="x" type="button" className={btn} aria-expanded={panel === "extend"} onClick={() => toggle("extend")}>Extend</button>);
  }

  // 0180: the server names the last day an extension in force covers. Stopping it is how management blocks again.
  const extendedTo = typeof item.extra.extendedTo === "string" ? item.extra.extendedTo : null;
  if (isDoc && item.state !== "met" && extendedTo && canExtend && item.extra.canExtend !== false) actions.push(<button key="stop" type="button" className={btn} aria-expanded={panel === "stop"} onClick={() => toggle("stop")}>Stop extension</button>);

  // 0123: a document issue that blocks offers the Owner exception; once allowed the row reads Expired Doc, Owner exception, with Details.
  const issue = isDoc && item.extra.issueKey ? item.extra.issueLabel ?? "Document issue" : null;
  const ovr = item.extra.override && typeof item.extra.override === "object" ? item.extra.override : null;
  if (issue && ovr) actions.unshift(<button key="details" type="button" className={btn} aria-expanded={panel === "details"} onClick={() => toggle("details")}>Details</button>);
  // Approving a document happens where the document is reviewed; it is not the date extension.
  if (isDoc && waiver === "awaiting_review" && hasPermission("documents.manage")) actions.unshift(<Link key="review" to={`/care-team/${caregiverRecordId}?tab=documents`} className={btn}>Review document</Link>);
  const chip = chipFor(item);
  const received = waiver === "received" ? receipt : undefined;
  const name = isDoc ? requirementNames[item.requirement]! : item.label;
  const detail = extraDetail(item, chip.label);
  const signin = item.requirement === "signin";
  const status = (
    <div className="flex flex-wrap items-center gap-1.5">
      {issue && ovr ? <span className="text-[13px] font-semibold" data-testid="issue-label">{issue}</span> : null}
      {issue && !ovr && !["missing", "awaiting_review"].includes(item.extra.issueStatus ?? "")
        ? <StatusChip tone={chip.tone} testId="issue-label">{issue}</StatusChip>
        : <StatusChip tone={chip.tone}>{chip.mark ? <span aria-hidden="true">{chip.mark} </span> : null}{chip.label}</StatusChip>}
      {signin && item.state !== "met" ? <InfoTip label="About app sign-in">Confirm the email, send the invitation, then ask them to sign in once. Resend if it expired; check spam first.</InfoTip> : null}
    </div>
  );
  const date = (
    <>
      {received ? `Received ${reportDate(received.receivedAt)}, ${received.receivedByName}` : dateLine(item)}
      {received && dateLine(item) ? <Small>{dateLine(item)}</Small> : null}
      {detail ? <Small>{detail}</Small> : null}
      {signin && item.extra.override ? <span className="inline-block rounded-md bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900" data-testid="override-badge">{OVERRIDE_BADGE_TEXT}</span> : null}
      {signin && item.state !== "met" && canOverride && !backgroundClear ? <div data-testid="override-needs-background"><HelpLine label="No override without a background check">The first sign-in can be waived only after the background check is clear. There is no override for the background check.</HelpLine></div> : null}
      {signin && item.extra.lastSentAt ? <Small>Last sent {formatDateTime(item.extra.lastSentAt)}</Small> : null}
    </>
  );
  // The server says what blocks. A server with 0170 sends extra.waiver and decides blocking itself; without it the agency's old switch still applies.
  const effect = blocked ? <><StatusChip tone="bad">Blocks shifts</StatusChip>{waiver === "extended" ? <Small>Extending the date does not lift the block</Small> : null}</>
    : isDoc && item.state !== "met" && extendedTo ? <><NoRestriction /><Small>Extended to {reportDate(extendedTo)}</Small></>
    : waiver === "extended" ? <><NoRestriction /><Small>Date extended; the document is not verified</Small></>
    : !("waiver" in item.extra) && item.state === "overdue" ? <><NoRestriction /><Small>Flagged only; the agency has not switched enforcement on</Small></>
    : !approvedForWork && item.state !== "met" && (signin || item.requirement === "training") ? <span className="text-[13px] text-og-sub">Needed for work approval</span>
    : <NoRestriction />;
  return (
    <RecordRow requirement={item.requirement} name={name} status={status} date={date} effect={effect}
      action={actions.length > 0 ? <div className="flex flex-wrap gap-x-3">{actions}</div> : null}
      panel={panel || state.error || state.done ? <>
      {panel === "view" ? <p className="text-sm text-og-ink">{item.detail ?? "Verified"}{item.metOn ? ` on ${reportDate(item.metOn)}` : ""}{item.actorName ? ` by ${item.actorName}` : ""}. There is no override for the background check.</p> : null}
      {panel === "details" && ovr ? <OverrideDetails caregiverRecordId={caregiverRecordId} item={item} canRevoke={canCompliance && overrides.available} releases={!newRules} /> : null}
      {panel === "verify" ? (
        <form className="mt-2 grid gap-2 sm:grid-cols-[auto_1fr_auto] sm:items-end" onSubmit={(e) => {
          e.preventDefault();
          if (f.note.trim().length < 3) return setState({ busy: false, error: "Enter a short evidence note.", done: null });
          void run(() => canCompliance
            ? api.post(`${base}/background-check/verify`, { organizationId: activeOrganizationId, result: f.result, evidenceNote: f.note.trim() }, { idempotencyKey: key.current })
            : api.post(`${base}/background-check/status`, { organizationId: activeOrganizationId, status: "requested", note: f.note.trim() }, { idempotencyKey: key.current }),
            "Background check saved.", "Not saved.");
        }}>
          {canCompliance ? (
            <div><label htmlFor={`bg-result-${caregiverRecordId}`} className="block text-xs font-medium text-slate-700">Result</label>
              <select id={`bg-result-${caregiverRecordId}`} value={f.result} onChange={(e) => set("result")(e.target.value)} className={inputClass}><option value="approved">Approved</option><option value="not_approved">Not approved</option></select></div>
          ) : <p className="text-xs text-slate-600">Only an administrator can verify the result. This records that it was requested.</p>}
          <div><label htmlFor={`bg-note-${caregiverRecordId}`} className="block text-xs font-medium text-slate-700">Evidence note (no results or personal details)</label>
            <input id={`bg-note-${caregiverRecordId}`} value={f.note} maxLength={500} onChange={(e) => set("note")(e.target.value)} className={inputClass} /></div>
          <Button type="submit" disabled={state.busy}>{state.busy ? "Saving..." : "Save"}</Button>
        </form>
      ) : null}
      {panel === "training" ? (
        <form className="mt-2 grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end" onSubmit={(e) => {
          e.preventDefault();
          const reopen = a === "reopen";
          if (reopen && f.reason.trim().length < 3) return setState({ busy: false, error: "Give a reason to reopen.", done: null });
          void run(() => api.post(`${base}/onboarding/items`, {
            organizationId: activeOrganizationId, requirementKey: "training", action: reopen ? "reopen" : "complete",
            ...(reopen ? { reason: f.reason.trim() } : { completedOn: f.date || null }),
          }, { idempotencyKey: key.current }), reopen ? "Training reopened." : "Training recorded.", "Not saved.");
        }}>
          {a === "reopen"
            ? <div className="sm:col-span-2"><label htmlFor={`tr-reason-${caregiverRecordId}`} className="block text-xs font-medium text-slate-700">Reason</label><input id={`tr-reason-${caregiverRecordId}`} value={f.reason} maxLength={500} onChange={(e) => set("reason")(e.target.value)} className={inputClass} /></div>
            : <div className="sm:col-span-2"><label htmlFor={`tr-date-${caregiverRecordId}`} className="block text-xs font-medium text-slate-700">Completed on (blank = today)</label><input id={`tr-date-${caregiverRecordId}`} type="date" value={f.date} onChange={(e) => set("date")(e.target.value)} className={inputClass} /></div>}
          <Button type="submit" disabled={state.busy}>{state.busy ? "Saving..." : "Save"}</Button>
        </form>
      ) : null}
      {panel === "contact" ? (
        <form className="mt-2 grid gap-2 sm:grid-cols-[1fr_auto] sm:items-end" onSubmit={(e) => { e.preventDefault(); void addAndSend(); }}>
          <div><div className="flex items-center gap-1.5"><label htmlFor={`ct-email-${caregiverRecordId}`} className="block text-xs font-medium text-slate-700">Caregiver's own email</label><InfoTip label="About this email">{hasContact ? "This changes the contact address. The existing sign-in stays the same." : "The caregiver gets an email with a temporary password and sets their own at first sign-in."}</InfoTip></div>
            <input id={`ct-email-${caregiverRecordId}`} type="email" inputMode="email" autoComplete="off" value={f.email} maxLength={254} onChange={(e) => set("email")(e.target.value)} className={inputClass} /></div>
          <Button type="submit" disabled={state.busy}>{state.busy ? "Saving..." : hasContact ? "Save contact email" : "Save and send sign-in link"}</Button>
        </form>
      ) : null}
      {panel === "override" ? (
        <form className="mt-2 space-y-2 rounded-md border border-amber-300 bg-amber-50 p-2" aria-label="Waive first sign-in" onSubmit={(e) => {
          e.preventDefault();
          if (f.reason.trim().length < 5) return setState({ busy: false, error: "Write why you are waiving the first sign-in (at least 5 characters).", done: null });
          void run(() => api.post(`${base}/signin-override`, { organizationId: activeOrganizationId, reason: f.reason.trim() }), "First sign-in waived. It is recorded with your name, the time and your reason. Work approval is still a separate step.", "Not recorded.");
        }}>
          <p className="text-sm text-amber-950">This removes the first sign-in from what work approval waits for. It does not sign them in, send an invitation or approve them for work. They cannot verify a visit until they sign in.</p>
          <p className="text-sm text-amber-950">It does not allow a blocked shift: CPR, TB, background and service approval still apply.</p>
          <div><label htmlFor={`ov-reason-${caregiverRecordId}`} className="block text-xs font-medium text-slate-800">Reason (required)</label>
            <textarea id={`ov-reason-${caregiverRecordId}`} value={f.reason} maxLength={500} rows={3} onChange={(e) => set("reason")(e.target.value)} className={inputClass} /></div>
          <Button type="submit" disabled={state.busy}>{state.busy ? "Saving..." : "Waive first sign-in"}</Button>
        </form>
      ) : null}
      {panel === "extend" ? (
        <form className="mt-2 grid gap-2 sm:grid-cols-[1fr_2fr_auto] sm:items-end" onSubmit={(e) => {
          e.preventDefault();
          if (!f.date) return setState({ busy: false, error: "Choose the new due date.", done: null });
          if (f.reason.trim().length < 3) return setState({ busy: false, error: "Give a reason for the extension.", done: null });
          void run(() => api.post(`${base}/cpr-tb/extend`, { organizationId: activeOrganizationId, requirement: item.requirement, newDueDate: f.date, reason: f.reason.trim() }, { idempotencyKey: key.current }),
            "Due date extended.", "Not extended.");
        }}>
          <div><label htmlFor={`ex-date-${item.requirement}`} className="block text-xs font-medium text-slate-700">New due date</label><input id={`ex-date-${item.requirement}`} type="date" value={f.date} min={item.dueDate ?? undefined} onChange={(e) => set("date")(e.target.value)} className={inputClass} /></div>
          <div><label htmlFor={`ex-reason-${item.requirement}`} className="block text-xs font-medium text-slate-700">Reason (required)</label><input id={`ex-reason-${item.requirement}`} value={f.reason} maxLength={500} onChange={(e) => set("reason")(e.target.value)} className={inputClass} /></div>
          <Button type="submit" disabled={state.busy}>{state.busy ? "Saving..." : "Extend"}</Button>
        </form>
      ) : null}
      {panel === "stop" ? (
        <form className="mt-2 grid gap-2 sm:grid-cols-[1fr_auto] sm:items-end" aria-label="Stop extension" onSubmit={(e) => {
          e.preventDefault();
          if (f.reason.trim().length < 3) return setState({ busy: false, error: "Give a reason.", done: null });
          void run(() => api.post(`${base}/cpr-tb/extend`, { organizationId: activeOrganizationId, requirement: item.requirement, stop: true, reason: f.reason.trim() }, { idempotencyKey: key.current }),
            "Extension stopped. New shifts are blocked until the document is verified or the date is extended.", "Not stopped.");
        }}>
          <div><label htmlFor={`stop-reason-${item.requirement}`} className="block text-xs font-medium text-slate-700">Reason (required)</label><input id={`stop-reason-${item.requirement}`} value={f.reason} maxLength={500} onChange={(e) => set("reason")(e.target.value)} className={inputClass} /></div>
          <Button type="submit" disabled={state.busy}>{state.busy ? "Saving..." : "Stop extension"}</Button>
        </form>
      ) : null}
      <UnsavedNote show={dirty && !state.busy} />
      {state.error ? <p role="alert" className="mt-1 text-sm text-red-700">{state.error}</p> : null}
      {state.done ? <p role="status" className="mt-1 text-sm text-emerald-800">{state.done}</p> : null}
      </> : null} />
  );
}

/** Readiness (mockup C3): the hold banner and one table of requirements, ending in the single Approve for work step. */
export function ReadinessChecklist({ caregiverRecordId, canManage, hasContact }: { caregiverRecordId: string; canManage: boolean; hasContact: boolean }) {
  const { hasPermission, activeOrganizationId } = useOrganization();
  const api = useAwsApi();
  const refresh = useRefreshReadiness();
  const canCompliance = hasPermission("caregivers.compliance.manage");
  // caregivers.compliance.extend exists only once migration 0170 is applied, so it also says which CPR/TB rules the server is running.
  const newRules = hasPermission("caregivers.compliance.extend");
  const canRead = canManage || canCompliance || hasPermission("readiness.read");
  const { readiness: q, blocked, reasons } = useSchedulingHold(caregiverRecordId, canRead);
  const receipts = useReceipts(caregiverRecordId, canRead && !!q.data?.items.some((x) => (x.extra as { waiver?: string | null }).waiver === "received"));
  const [approve, setApprove] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const [viewApproval, setViewApproval] = useState(false);
  const inFlight = useRef(false);
  const approveKey = useRef(newIdempotencyKey());
  if (!canRead) return null;
  if (q.isLoading) return <Card className="p-4"><p className="text-sm text-slate-500">Loading…</p></Card>;
  if (q.isError || !q.data) return <Card className="p-4"><p role="alert" className="text-sm text-red-700">{message(q.error, "Readiness could not be loaded. Reload the page.")}</p></Card>;
  const r = q.data;
  const inactive = r.status === "inactive";
  const isApproved = r.status === "approved" || r.status === "active";
  async function doApprove() {
    if (inFlight.current) return; // a double-click sends one request; the server also guarantees one approval record
    inFlight.current = true;
    setApprove({ busy: true, error: null });
    try {
      await api.post(`/v1/caregivers/${encodeURIComponent(caregiverRecordId)}/approve`, { organizationId: activeOrganizationId }, { idempotencyKey: approveKey.current });
      approveKey.current = newIdempotencyKey();
      await refresh();
      setApprove({ busy: false, error: null });
    } catch (cause) {
      setApprove({ busy: false, error: message(cause, "Not approved.") });
    } finally { inFlight.current = false; }
  }
  const waiting = r.waitingOn.length > 0 ? `Waiting on: ${r.waitingOn.join(", ")}` : null;
  const canSetup = hasPermission("readiness.manage") || hasPermission("documents.requirements.manage");
  const setupGaps = r.items.filter((i) => (i.requirement === "cpr" || i.requirement === "tb") && /not set up/i.test(i.detail ?? ""));
  // A met App sign-in needs no action here (it is managed on Overview); it stays in the table while something is open or it was waived.
  const items = r.items.filter((i) => i.requirement !== "signin" || i.state !== "met" || !!i.extra.override);
  const approvedText = r.approvalSource === "legacy_status" ? "Approved before this checklist existed" : `Approved ${r.approvedAt ? formatDateTime(r.approvedAt) : ""}${r.approvedByName ? ` by ${r.approvedByName}` : ""}`.trim();
  const approvedShort = r.approvalSource === "legacy_status" ? approvedText : [r.approvedAt ? reportDate(r.approvedAt) : "", r.approvedByName].filter(Boolean).join(", ");
  const dueNote = !newRules && r.items.some((i) => (i.state === "pending" || i.state === "overdue") && i.kind === "flexible");
  return (
    <section aria-label="Readiness" data-testid="readiness-checklist" className="space-y-3.5">
      {reasons.length > 0 ? (
        <div role="status" data-testid="scheduling-hold" className={`${cardClass} flex flex-wrap items-center gap-x-3 gap-y-2 px-[18px] py-[17px] text-sm max-[900px]:flex-col max-[900px]:items-start max-[900px]:px-3.5 max-[900px]:py-3`}>
          <StatusChip tone="bad">On hold</StatusChip>
          <p className="min-w-0 flex-1">New shifts are blocked: {reasons.join("; ")}.</p>
        </div>
      ) : null}
      {setupGaps.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2" data-testid="cpr-tb-setup">
          {canSetup ? <Link to="/care-team#readiness-setup" className={rowButton}>Set up CPR and TB</Link> : <span className="text-sm text-slate-700">Ask an administrator to set up CPR and TB.</span>}
          <HelpLine>An agency setup step: it does not change this caregiver's work approval.</HelpLine>
        </div>
      ) : null}
      <div className={cardClass}>
        <div className="flex items-center gap-1.5 border-b border-og-line px-[18px] py-[17px] max-[900px]:px-3.5"><h2 className="text-[15px] font-bold">Requirements</h2>{dueNote ? <InfoTip label="About Requirements">{`CPR and TB are due ${r.graceDays} days after the hire date unless an administrator extends one. Before the due date they do not block approval or shifts.`}</InfoTip> : null}</div>
        <RecordTable label="Requirements" first="Requirement">
          {items.map((i) => <Row key={i.requirement} item={i} receipt={receipts.find((x) => x.requirement === i.requirement)} caregiverRecordId={caregiverRecordId} canManage={canManage} canCompliance={canCompliance} canExtend={newRules || canCompliance} newRules={newRules} hasContact={hasContact} blocked={blocked.has(i.requirement)} approvedForWork={isApproved}
            canOverride={hasPermission("caregivers.signin_override") && (!newRules || hasPermission("overrides.manage"))} backgroundClear={r.items.find((x) => x.requirement === "background")?.state === "met"} />)}
          <RecordRow requirement="approve" name="Work approval"
            status={<StatusChip tone={isApproved ? "ok" : "neutral"} testId="work-approval-chip">{isApproved ? <><span aria-hidden="true">✓ </span>Approved</> : inactive ? WORK_STATUS_LABEL[r.status] : "Not approved"}</StatusChip>}
            date={<><span id="approve-reason">{isApproved ? approvedShort : inactive ? (waiting ?? "Inactive. Approve to reactivate.") : waiting ?? "Every required item is done"}</span>{!isApproved && !inactive ? <Small>{r.met} of {r.total} done</Small> : null}</>}
            effect={isApproved ? <NoRestriction /> : <span className="text-og-sub">—</span>}
            action={isApproved ? <button type="button" className={btn} aria-expanded={viewApproval} onClick={() => setViewApproval((v) => !v)}>View</button>
              : canManage ? <button type="button" className={btn} disabled={!r.canApprove || approve.busy} aria-describedby="approve-reason" onClick={() => void doApprove()}>{approve.busy ? "Approving…" : inactive ? "Reactivate" : "Approve"}</button> : null}
            panel={approve.error ? <p role="alert" className="text-sm text-red-700">{approve.error}</p> : viewApproval ? <p className="text-sm">{approvedText}. {r.hireDate ? `Hired ${reportDate(r.hireDate)}.` : "Hire date not recorded."}</p> : null} />
        </RecordTable>
      </div>
      <ShiftExceptions caregiverRecordId={caregiverRecordId} enabled={hasPermission("overrides.manage")} />
    </section>
  );
}
