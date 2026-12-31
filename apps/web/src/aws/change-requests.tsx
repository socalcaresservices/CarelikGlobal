// Assignment change requests (0183). The caregiver's form under My clients (English and Spanish) and the office's review in Action needed.
// A request changes nothing by itself: the office uses the existing Unassign / Reassign / Assign actions, then marks the request completed.
import { useContext, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@carelik/ui";
import { newIdempotencyKey } from "@/lib/sv-backend";
import { formatDateOnly } from "@/lib/service-verification";
import { caregiverClientLabel, sharedNames } from "@/lib/caregiver-client-label";
import type { MessageKey } from "@/i18n/en";
import { useOrganization } from "@/providers/organization-provider";
import { AwsApiContext } from "./aws-workspace";
import { useCaregivers } from "./care-team-admin";
import { CaregiverPicker } from "./caregiver-picker";
import { nameWithCode } from "./name-label";
import { InfoTip } from "./ui/info-tip";
import { saveFailed } from "./unsaved-changes";
import { CHANGE_REQUESTS_KEY, KIND_LABEL, REQUEST_KINDS, STATUS_LABEL, needsClient, useChangeRequests, type ChangeRequest, type RequestKind } from "./change-requests-data";

type T = (key: MessageKey, vars?: Record<string, string | number>) => string;
const field = "mt-1 block w-full rounded-lg border border-slate-200 px-2.5 py-2 text-sm";
const STATUS_TONE: Record<ChangeRequest["status"], string> = {
  pending: "bg-amber-100 text-amber-900", under_review: "bg-sky-100 text-sky-900", approved: "bg-emerald-100 text-emerald-900", declined: "bg-slate-200 text-slate-800", completed: "bg-slate-200 text-slate-800",
};
const day = (iso: string) => formatDateOnly(iso.slice(0, 10));

/** Under My clients: ask the office for a change, and see what the office answered. Shows nothing on a server without 0183. */
export function CaregiverChangeRequests({ t, clients }: { t: T; clients: ReadonlyArray<{ client_id: string; client_code: string; display_label?: string | null }> }) {
  const api = useContext(AwsApiContext);
  const { activeOrganizationId } = useOrganization();
  const queryClient = useQueryClient();
  const list = useChangeRequests(api, activeOrganizationId);
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<RequestKind | "">("");
  const [client, setClient] = useState("");
  const [date, setDate] = useState("");
  const [reason, setReason] = useState("");
  const [comments, setComments] = useState("");
  const [state, setState] = useState<{ busy: boolean; error: string | null; done: string | null }>({ busy: false, error: null, done: null });
  const key = useRef(newIdempotencyKey());
  if (!api || !list.data?.available || list.data.office) return null;
  const shared = sharedNames(clients.map((c) => c.display_label ?? null));
  const label = (c: { client_code: string; display_label?: string | null }) => caregiverClientLabel(c.display_label ?? null, c.client_code, t("cg.visit.client"), shared);
  const refresh = () => queryClient.invalidateQueries({ queryKey: [CHANGE_REQUESTS_KEY] });
  async function submit() {
    if (!kind) return setState({ busy: false, error: t("cg.visit.req.err.kind"), done: null });
    if (needsClient(kind) && !client) return setState({ busy: false, error: t("cg.visit.req.err.client"), done: null });
    if (reason.trim().length < 3) return setState({ busy: false, error: t("cg.visit.req.err.reason"), done: null });
    setState({ busy: true, error: null, done: null });
    try {
      await api!.post("/v1/assignment-change-requests", { organizationId: activeOrganizationId, kind, clientId: kind === "additional_client" ? null : client || null,
        effectiveDate: date || null, reason: reason.trim(), confidentialComments: comments.trim() || null }, { idempotencyKey: key.current });
      key.current = newIdempotencyKey();
      const urgent = kind === "safety_concern";
      setKind(""); setClient(""); setDate(""); setReason(""); setComments(""); setOpen(false);
      setState({ busy: false, error: null, done: t(urgent ? "cg.visit.req.sent.urgent" : "cg.visit.req.sent") });
      await refresh();
    } catch (cause) { setState({ busy: false, error: saveFailed(cause), done: null }); }
  }
  const touch = () => { key.current = newIdempotencyKey(); };
  const mine = list.data.requests;
  return (
    <section aria-label={t("cg.visit.req.title")} className="space-y-2 border-t border-slate-200 pt-3" data-testid="change-requests">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5"><h2 className="text-sm font-semibold text-slate-950">{t("cg.visit.req.title")}</h2><InfoTip label={t("cg.visit.req.title")}>{t("cg.visit.req.intro")}</InfoTip></div>
        <button type="button" className="min-h-11 rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-800" aria-expanded={open} onClick={() => { setOpen((x) => !x); setState({ busy: false, error: null, done: null }); }}>
          {open ? t("cg.visit.req.close") : t("cg.visit.req.open")}
        </button>
      </div>
      {state.done ? <p role="status" className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900">{state.done}</p> : null}
      {open ? (
        <form className="space-y-2 rounded-2xl border border-slate-200 bg-slate-50 p-3" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          <label className="block text-sm font-medium text-slate-700">{t("cg.visit.req.kind")}
            <select className={field} value={kind} onChange={(e) => { setKind(e.target.value as RequestKind | ""); touch(); }}>
              <option value="">{t("cg.visit.req.kind.choose")}</option>
              {REQUEST_KINDS.map((k) => <option key={k} value={k}>{t(`cg.visit.req.kind.${k}` as MessageKey)}</option>)}
            </select>
          </label>
          {kind === "safety_concern" ? <p role="note" className="rounded-xl bg-red-50 p-3 text-sm font-medium text-red-900">{t("cg.visit.req.safety")}</p> : null}
          {kind && kind !== "additional_client" ? (
            <label className="block text-sm font-medium text-slate-700">{t("cg.visit.req.client")}
              <select className={field} value={client} onChange={(e) => { setClient(e.target.value); touch(); }}>
                <option value="">{kind === "other" ? t("cg.visit.req.client.none") : t("cg.visit.req.client.choose")}</option>
                {clients.map((c) => <option key={c.client_id} value={c.client_id}>{label(c)}</option>)}
              </select>
            </label>
          ) : null}
          <label className="block text-sm font-medium text-slate-700">{t("cg.visit.req.date")}
            <input type="date" className={field} value={date} onChange={(e) => { setDate(e.target.value); touch(); }} />
          </label>
          <label className="block text-sm font-medium text-slate-700">{t("cg.visit.req.reason")}
            <textarea className={field} rows={2} maxLength={500} value={reason} onChange={(e) => { setReason(e.target.value); touch(); }} />
          </label>
          <label className="block text-sm font-medium text-slate-700">{t("cg.visit.req.comments")}
            <textarea className={field} rows={2} maxLength={1000} value={comments} onChange={(e) => setComments(e.target.value)} />
          </label>
          {state.error ? <p role="alert" className="text-sm text-red-700">{state.error}</p> : null}
          <Button type="submit" className="min-h-12 w-full" disabled={state.busy}>{state.busy ? t("cg.visit.req.sending") : t("cg.visit.req.submit")}</Button>
        </form>
      ) : null}
      {mine.length > 0 ? (
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">{t("cg.visit.req.mine")}</h3>
          <ul className="mt-1 space-y-2" aria-label={t("cg.visit.req.mine")}>
            {mine.map((r) => <MyRequest key={r.requestId} r={r} t={t} label={r.clientId ? caregiverClientLabel(r.clientName, r.clientCode ?? "", t("cg.visit.client"), shared) : null} onDone={refresh} />)}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

function MyRequest({ r, t, label, onDone }: { r: ChangeRequest; t: T; label: string | null; onDone: () => Promise<unknown> }) {
  const api = useContext(AwsApiContext);
  const { activeOrganizationId } = useOrganization();
  const [reply, setReply] = useState("");
  const [state, setState] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const asks = r.status === "under_review" && !!r.clarificationQuestion && !r.clarificationReply;
  async function send() {
    if (reply.trim().length < 3) return;
    setState({ busy: true, error: null });
    try {
      await api!.post("/v1/assignment-change-requests", { organizationId: activeOrganizationId, requestId: r.requestId, reply: reply.trim() }, { idempotencyKey: newIdempotencyKey() });
      await onDone();
      setState({ busy: false, error: null });
    } catch (cause) { setState({ busy: false, error: saveFailed(cause) }); }
  }
  return (
    <li className="rounded-2xl border border-slate-200 bg-og-card p-3 text-sm">
      <p className="flex flex-wrap items-center gap-2">
        <span className="font-semibold text-slate-950">{t(`cg.visit.req.kind.${r.kind}` as MessageKey)}</span>
        <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_TONE[r.status]}`}>{t(`cg.visit.req.status.${r.status}` as MessageKey)}</span>
      </p>
      <p className="text-slate-600">{[label, t("cg.visit.req.sentOn", { date: day(r.createdAt) })].filter(Boolean).join(" · ")}</p>
      {r.decidedEffectiveDate ? <p className="text-slate-700">{t("cg.visit.req.effective", { date: day(r.decidedEffectiveDate) })}</p> : null}
      {r.decisionNote ? <p className="text-slate-700">{t("cg.visit.req.officeNote", { note: r.decisionNote })}</p> : null}
      {r.clarificationQuestion && r.status === "under_review" ? <p className="font-medium text-slate-900">{t("cg.visit.req.question", { question: r.clarificationQuestion })}</p> : null}
      {r.clarificationReply && r.status === "under_review" ? <p className="text-slate-700">{t("cg.visit.req.answered", { reply: r.clarificationReply })}</p> : null}
      {asks ? (
        <form className="mt-1 space-y-1" onSubmit={(e) => { e.preventDefault(); void send(); }}>
          <label className="block text-sm font-medium text-slate-700">{t("cg.visit.req.answer")}
            <textarea className={field} rows={2} maxLength={500} value={reply} onChange={(e) => setReply(e.target.value)} />
          </label>
          {state.error ? <p role="alert" className="text-sm text-red-700">{state.error}</p> : null}
          <Button type="submit" variant="secondary" className="min-h-11" disabled={state.busy || reply.trim().length < 3}>{t("cg.visit.req.answer.send")}</Button>
        </form>
      ) : null}
    </li>
  );
}

/** Action needed: caregiver requests waiting for the office. Urgent (safety) first. Shows nothing when there is none, or on a server without 0183. */
export function OfficeChangeRequests() {
  const api = useContext(AwsApiContext);
  const { activeOrganizationId, hasPermission } = useOrganization();
  const list = useChangeRequests(api, activeOrganizationId, hasPermission("assignments.manage"));
  const waiting = (list.data?.office ? list.data.requests : []).filter((r) => r.status === "pending" || r.status === "under_review" || r.status === "approved");
  if (waiting.length === 0) return null;
  return (
    <section aria-label="Caregiver requests" className="space-y-1" data-testid="office-change-requests">
      <h2 className="text-sm font-semibold text-og-ink">Caregiver requests <span className="font-og-mono tabular-nums">{waiting.length}</span></h2>
      <ul className="divide-y divide-og-line rounded-og border border-og-line bg-og-card">
        {waiting.map((r) => <OfficeRequest key={r.requestId} r={r} />)}
      </ul>
    </section>
  );
}

type Step = "clarify" | "approve" | "decline" | null;
function OfficeRequest({ r }: { r: ChangeRequest }) {
  const api = useContext(AwsApiContext);
  const { activeOrganizationId } = useOrganization();
  const queryClient = useQueryClient();
  const caregivers = useCaregivers();
  const [step, setStep] = useState<Step>(null);
  const [note, setNote] = useState("");
  const [replacement, setReplacement] = useState("");
  const [date, setDate] = useState(r.requestedEffectiveDate ?? "");
  const [state, setState] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const id = `acr-${r.requestId.slice(0, 8)}`;
  const open = r.status === "pending" || r.status === "under_review";
  async function act(action: "review" | "clarify" | "approve" | "decline" | "complete") {
    if ((action === "clarify" || action === "decline") && note.trim().length < 3) return setState({ busy: false, error: action === "clarify" ? "Write the question for the caregiver." : "Give the caregiver a reason for declining." });
    setState({ busy: true, error: null });
    try {
      await api!.post(`/v1/assignment-change-requests/${encodeURIComponent(r.requestId)}/decision`, { organizationId: activeOrganizationId, action, note: note.trim() || null,
        replacementCaregiverRecordId: action === "approve" ? replacement || null : null, effectiveDate: action === "approve" ? date || null : null, expectedStatus: r.status }, { idempotencyKey: newIdempotencyKey() });
      setStep(null); setNote("");
      setState({ busy: false, error: null });
    } catch (cause) { setState({ busy: false, error: saveFailed(cause) }); }
    await queryClient.invalidateQueries({ queryKey: [CHANGE_REQUESTS_KEY] });
  }
  const btn = "inline-flex min-h-[32px] items-center rounded-md border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-800 hover:bg-slate-50 [@media(pointer:coarse)]:min-h-[44px]";
  const others = (caregivers.data ?? []).filter((c) => c.status !== "inactive" && c.caregiverRecordId !== r.caregiverRecordId);
  return (
    <li className="space-y-1 px-3 py-2 text-sm">
      <p className="flex flex-wrap items-center gap-2">
        {r.urgent ? <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-800">Urgent</span> : null}
        <span className="font-semibold text-og-ink">{KIND_LABEL[r.kind]}</span>
        <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_TONE[r.status]}`}>{STATUS_LABEL[r.status]}</span>
        <span className="text-og-sub">
          {r.caregiverRecordId ? <Link className="underline" to={`/care-team/${r.caregiverRecordId}?tab=assignments`}>{nameWithCode(r.caregiverName ?? null, r.caregiverCode ?? "", r.caregiverDuplicateName)}</Link> : null}
          {r.clientId ? <> · <Link className="underline" to={`/clients/${r.clientId}`}>{nameWithCode(r.clientName, r.clientCode ?? "", r.duplicateName)}</Link></> : null}
          {` · sent ${day(r.createdAt)}`}{r.requestedEffectiveDate ? ` · asked for ${day(r.requestedEffectiveDate)}` : ""}
        </span>
      </p>
      <p className="text-slate-800">{r.reason}</p>
      {r.confidentialComments ? <p className="text-slate-700"><span className="font-medium">Confidential: </span>{r.confidentialComments}</p> : null}
      {r.clarificationQuestion && open ? <p className="text-slate-700"><span className="font-medium">Asked: </span>{r.clarificationQuestion}{r.clarificationReply ? <> <span className="font-medium">Answer: </span>{r.clarificationReply}</> : " (no answer yet)"}</p> : null}
      {r.status === "approved" ? (
        <p className="text-slate-700">
          Approved{r.decidedEffectiveDate ? ` from ${day(r.decidedEffectiveDate)}` : ""}{r.replacementCaregiverName ? `, replacement ${r.replacementCaregiverName}` : ""}.
          {" "}The request changes nothing by itself: make the change with Unassign, Reassign or Assign, then mark it completed.
        </p>
      ) : null}
      {r.clientId && (r.futureShifts ?? 0) > 0 ? <p className="text-slate-700">{r.futureShifts} scheduled {r.futureShifts === 1 ? "shift" : "shifts"} ahead with this client. <Link className="font-medium underline" to={`/schedule?client=${encodeURIComponent(r.clientId)}`}>Review on the Schedule</Link></p> : null}
      <div className="flex flex-wrap items-center gap-1.5">
        {r.status === "pending" ? <button type="button" className={btn} disabled={state.busy} onClick={() => void act("review")}>Start review</button> : null}
        {open ? <>
          <button type="button" className={btn} aria-expanded={step === "clarify"} onClick={() => setStep(step === "clarify" ? null : "clarify")}>Request clarification</button>
          <button type="button" className={btn} aria-expanded={step === "approve"} onClick={() => setStep(step === "approve" ? null : "approve")}>Approve</button>
          <button type="button" className={btn} aria-expanded={step === "decline"} onClick={() => setStep(step === "decline" ? null : "decline")}>Decline</button>
        </> : null}
        {r.status === "approved" ? <>
          {r.caregiverRecordId ? <Link className={btn} to={`/care-team/${r.caregiverRecordId}?tab=assignments`}>Open assignments</Link> : null}
          <button type="button" className={btn} disabled={state.busy} onClick={() => void act("complete")}>Mark completed</button>
        </> : null}
      </div>
      {step ? (
        <form className="grid gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2 sm:grid-cols-2" aria-label={`${step === "clarify" ? "Request clarification" : step === "approve" ? "Approve request" : "Decline request"}`} onSubmit={(e) => { e.preventDefault(); void act(step); }}>
          {step === "approve" ? <>
            <div>
              <CaregiverPicker id={`${id}-rep`} label="Replacement caregiver (optional)" className={field} value={replacement} placeholder="No replacement chosen" onChange={setReplacement} caregivers={others} />
            </div>
            <label className="block text-xs font-medium text-slate-600">Effective date (optional)<input type="date" className={field} value={date} onChange={(e) => setDate(e.target.value)} /></label>
          </> : null}
          <label className="block text-xs font-medium text-slate-600 sm:col-span-2">{step === "clarify" ? "Question for the caregiver" : step === "decline" ? "Reason shown to the caregiver" : "Note shown to the caregiver (optional)"}
            <input className={field} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          <div className="sm:col-span-2"><Button type="submit" variant="secondary" disabled={state.busy}>{state.busy ? "Saving..." : step === "clarify" ? "Send question" : step === "approve" ? "Approve request" : "Decline request"}</Button></div>
        </form>
      ) : null}
      {state.error ? <p role="alert" className="text-sm text-red-700">{state.error}</p> : null}
    </li>
  );
}
