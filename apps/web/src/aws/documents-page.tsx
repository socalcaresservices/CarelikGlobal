import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Button } from "@carelik/ui";
import { newIdempotencyKey } from "@/lib/sv-backend";
import { useOrganization } from "@/providers/organization-provider";
import { useAwsApi } from "./aws-workspace";
import { prepareDocumentFile } from "./document-file";
import { Link } from "react-router-dom";
import { documentDateLine, documentStatusLabel, isDueSoon, isOverdue, isToReview, matchesFilter, parseReminderDays, uploadFailureMessage, type DocumentFilter, type DocumentType, type Person, type StaffDocument } from "./document-status";
import { useAttentionOverview } from "./attention";
import { Disclosure } from "./ui/disclosure";
import { PageHeader } from "./ui/page-header";
import { StatusChip } from "./ui/status-chip";
import { formatDateOnly, formatDateTime } from "@/lib/service-verification";
import { actionBtn, actionBtnPrimary, linkClass } from "./ui-classes";
import { InfoTip } from "./ui/info-tip";
import { ApiRequestError } from "@/lib/aws-api";
import { MobileSortControl, SortButton, SortTh } from "./ui/sort-th";
import { ExportMenu } from "./export-menu";
import { useSortedRows } from "./ui/table-sort";
import { useCgT } from "./cg-shell-i18n";
import { localizedFailure } from "@/lib/localized-failure";
import { HelpLine } from "./ui/help-line";


import { confirmLeave, saveFailed, useUnsavedChanges } from "./unsaved-changes";
import { LeaveGuard, UnsavedNote } from "./unsaved-changes-ui";
const message = (cause: unknown, fallback: string) => (cause instanceof Error ? cause.message : fallback);
const DOC_FORM = "document-row-form";
/** 0109 routes are released behind a switch: until then the API answers 404, which is said plainly rather than as a failure. */
const cleanupMessage = (cause: unknown, fallback: string) =>
  cause instanceof ApiRequestError && cause.status === 404 && cause.code !== "not_found" ? "This is not available in this environment yet." : message(cause, fallback);

type CgT = ReturnType<typeof useCgT>["t"];
/** The caregiver's own wording for a document's date line and status chip (the staff wording stays in document-status.ts). Same rules, same tones; only the words differ. */
function cgDateLine(t: CgT, d: StaffDocument): string | null {
  const expiry = d.verifiedExpiresOn;
  if (expiry && d.daysUntil !== null) {
    const date = formatDateOnly(expiry);
    if (d.daysUntil < 0) return t("cg.shell.docs.dateExpired", { date, n: -d.daysUntil });
    if (d.daysUntil === 0) return t("cg.shell.docs.dateExpiresToday", { date });
    return t("cg.shell.docs.dateExpiresIn", { date, n: d.daysUntil });
  }
  if (d.dueOn && d.daysUntil !== null) {
    const date = formatDateOnly(d.dueOn);
    if (d.daysUntil < 0) return t("cg.shell.docs.dateDueAgo", { date, n: -d.daysUntil });
    if (d.daysUntil === 0) return t("cg.shell.docs.dateDueToday", { date });
    return t("cg.shell.docs.dateDueIn", { date, n: d.daysUntil });
  }
  return null;
}
function cgStatusLabel(t: CgT, d: StaffDocument): string {
  const n = d.daysUntil;
  switch (d.displayStatus) {
    case "expired": return n !== null && n < 0 ? t("cg.shell.docs.status.expiredAgo", { n: -n }) : t("cg.shell.docs.status.expired");
    case "overdue": return n !== null && n < 0 ? t("cg.shell.docs.status.overdueFor", { n: -n }) : t("cg.shell.docs.status.overdue");
    case "expiring": return n === null ? t("cg.shell.docs.status.expiringSoon") : n === 0 ? t("cg.shell.docs.status.expiresToday") : t("cg.shell.docs.status.expiresIn", { n });
    case "rejected": return t("cg.shell.docs.status.rejected");
    case "awaiting_review": return t("cg.shell.docs.status.awaitingReview");
    case "verified": return t("cg.shell.docs.status.current");
    case "requested": return n !== null && n >= 0 && d.dueOn ? (n === 0 ? t("cg.shell.docs.status.requestedToday") : t("cg.shell.docs.status.requestedIn", { n })) : t("cg.shell.docs.status.requested");
  }
}
/** The failure sentence for an upload: our own words are translated; the server's sentence, when there is one, is kept as it came. */
function cgUploadFailure(t: CgT, cause: unknown): string {
  const raw = cause instanceof Error ? cause.message.trim() : "";
  if (!raw || /failed to fetch|networkerror|load failed|network request failed/i.test(raw)) return t("cg.shell.docs.upload.noConnection");
  return `${/[.!?]$/.test(raw) ? raw : `${raw}.`} ${t("cg.shell.docs.upload.nothingSaved")}`;
}

/** Cancel a request that has no upload yet: a reason is required; the request is closed and kept for the record, never deleted. */
function CancelRequestForm({ doc, onDone, onClose }: { doc: StaffDocument; onDone: (savedMessage: string) => void; onClose: () => void }) {
  const api = useAwsApi();
  const { activeOrganizationId } = useOrganization();
  const [reason, setReason] = useState("");
  const [state, setState] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const key = useRef(newIdempotencyKey());
  const dirty = reason !== "";
  useUnsavedChanges(dirty, DOC_FORM);
  async function submit() {
    if (reason.trim().length < 3) return setState({ busy: false, error: "Give a reason (at least 3 characters)." });
    setState({ busy: true, error: null });
    try {
      await api.post(`/v1/documents/${encodeURIComponent(doc.documentId)}/cancel`, { organizationId: activeOrganizationId, reason: reason.trim() }, { idempotencyKey: key.current });
      onDone(`Changes saved. Request cancelled. ${doc.documentTypeName} for ${doc.personName} is no longer requested; the record and your reason are kept.`);
    } catch (cause) {
      setState({ busy: false, error: cleanupMessage(cause, "The request was not cancelled. Try again.") });
    }
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); void submit(); }} className="mt-1 flex flex-wrap items-end gap-2 rounded-md bg-slate-50 p-2" aria-label="Cancel this request">
      <label className="min-w-[12rem] flex-1 text-sm font-medium text-slate-700">
        Reason for cancelling (required)
        <input value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} className="mt-0.5 block w-full rounded-lg border border-slate-200 min-h-11 px-2.5 py-1.5 text-base md:min-h-0 md:text-sm" />
      </label>
      <Button type="submit" className="min-h-[44px] md:min-h-[32px]" disabled={state.busy || !dirty}>{state.busy ? "Saving..." : "Cancel request"}</Button>
      <button type="button" className={actionBtn} onClick={() => confirmLeave(onClose, DOC_FORM)}>Keep request</button>
      <UnsavedNote show={dirty && !state.busy} />
      {state.error ? <p role="alert" className="basis-full text-sm text-red-700">{state.error}</p> : null}
    </form>
  );
}

/** Upload form: the file is stored and recorded by the server before success is shown. */
export function UploadForm({ doc, onDone, ensureDocumentId }: {
  doc: Pick<StaffDocument, "documentTypeName" | "requiresExpiry"> & { documentId: string | null };
  onDone: (savedMessage: string) => void;
  /** Where no record exists yet (the caregiver's own profile): creates it at Save, so one step uploads and nothing is left behind if the form is closed. */
  ensureDocumentId?: () => Promise<string>;
}) {
  const { t, cg } = useCgT();
  const api = useAwsApi();
  const { activeOrganizationId } = useOrganization();
  const [file, setFile] = useState<File | null>(null);
  const [issuedOn, setIssuedOn] = useState("");
  const [expiresOn, setExpiresOn] = useState("");
  const [state, setState] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  // One key per upload attempt: a retry after a lost response cannot add a second version.
  const key = useRef(newIdempotencyKey());
  // Office staff get the shared save pattern. The caregiver app keeps its own translated prompts, so its Save stays on and explains what is missing.
  const dirty = !!file || !!issuedOn || !!expiresOn;
  useUnsavedChanges(!cg && dirty, DOC_FORM);

  async function submit() {
    if (!file) return setState({ busy: false, error: t("cg.shell.docs.upload.chooseFile") });
    if (doc.requiresExpiry && !expiresOn) return setState({ busy: false, error: t("cg.shell.docs.upload.enterExpiry") });
    if (issuedOn && expiresOn && expiresOn <= issuedOn) return setState({ busy: false, error: t("cg.shell.docs.upload.expiryBeforeIssue") });
    setState({ busy: true, error: null });
    try {
      const prepared = await prepareDocumentFile(file);
      const documentId = doc.documentId ?? (await ensureDocumentId!());
      await api.post(
        `/v1/documents/${encodeURIComponent(documentId)}/versions`,
        { organizationId: activeOrganizationId, contentType: prepared.contentType, fileBase64: prepared.base64, issuedOn: issuedOn || null, expiresOn: expiresOn || null },
        { idempotencyKey: key.current },
      );
      key.current = newIdempotencyKey();
      setState({ busy: false, error: null });
      onDone(t("cg.shell.docs.upload.saved"));
    } catch (cause) {
      setState({ busy: false, error: cg ? cgUploadFailure(t, cause) : uploadFailureMessage(cause) });
    }
  }

  return (
    <form onSubmit={(e) => { e.preventDefault(); void submit(); }} className="mt-1 space-y-2 rounded-md bg-slate-50 p-2">
      <label className="block text-xs font-medium text-slate-700">
        {t("cg.shell.docs.upload.photoOrPdf", { type: doc.documentTypeName })}
        <input
          type="file"
          accept="application/pdf,image/jpeg,image/png"
          onChange={(e) => { setFile(e.target.files?.[0] ?? null); key.current = newIdempotencyKey(); }}
          className="mt-0.5 block w-full text-sm"
        />
      </label>
      <div className="flex flex-wrap gap-2">
        <label className="text-xs font-medium text-slate-700">
          {t("cg.shell.docs.upload.issued")}
          <input type="date" value={issuedOn} onChange={(e) => setIssuedOn(e.target.value)} className="mt-0.5 block rounded-lg border border-slate-200 min-h-11 px-2.5 py-1.5 text-base md:min-h-0 md:text-sm" />
        </label>
        <label className="text-xs font-medium text-slate-700">
          {doc.requiresExpiry ? t("cg.shell.docs.upload.expiryRequired") : t("cg.shell.docs.upload.expiryOptional")}
          <input type="date" value={expiresOn} onChange={(e) => setExpiresOn(e.target.value)} className="mt-0.5 block rounded-lg border border-slate-200 min-h-11 px-2.5 py-1.5 text-base md:min-h-0 md:text-sm" />
        </label>
      </div>
      {state.error ? <p role="alert" className="text-sm text-red-700">{state.error}</p> : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" className="min-h-[44px] md:min-h-[32px]" disabled={state.busy || (!cg && !dirty)}>{state.busy ? t("cg.shell.docs.upload.saving") : t("cg.shell.docs.upload.save")}</Button>
        <UnsavedNote show={!cg && dirty && !state.busy} />
      </div>
    </form>
  );
}

export function OpenFileButton({ versionId, label, className }: { versionId: string; label?: string; className?: string }) {
  const { t, cg, language } = useCgT();
  const api = useAwsApi();
  const [state, setState] = useState<{ busy: boolean; error: string | null; url: string | null; type: string | null }>({ busy: false, error: null, url: null, type: null });
  async function open() {
    setState((s) => ({ ...s, busy: true, error: null }));
    try {
      const r = await api.get<{ contentType: string; fileBase64: string }>(`/v1/document-versions/${encodeURIComponent(versionId)}/file`);
      const bytes = Uint8Array.from(atob(r.fileBase64), (c) => c.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: r.contentType }));
      setState({ busy: false, error: null, url, type: r.contentType });
    } catch (cause) {
      setState({ busy: false, error: cg ? localizedFailure(cause, t("cg.shell.docs.couldNotOpen"), t, language) : message(cause, t("cg.shell.docs.couldNotOpen")), url: null, type: null });
    }
  }
  return (
    <div>
      <button type="button" onClick={() => void open()} disabled={state.busy} className={className ?? actionBtn}>
        {state.busy ? t("cg.shell.docs.opening") : label ?? t("cg.shell.docs.view")}
      </button>
      {state.error ? <p role="alert" className="mt-1 text-sm text-red-700">{state.error}</p> : null}
      {state.url ? (
        <p className="mt-1 text-sm">
          {state.type?.startsWith("image/") ? <img src={state.url} alt={t("cg.shell.docs.uploadedAlt")} className="mt-1 max-h-64 rounded border border-slate-200" /> : null}
          <a href={state.url} target="_blank" rel="noreferrer" className={linkClass}>{t("cg.shell.docs.openNewTab")}</a>
        </p>
      ) : null}
    </div>
  );
}

/** Approve / Reject for an authorized reviewer. Approve saves at once; Reject asks for the reason first. The server still decides who may review (self-review, CPR/TB). */
function useReviewDecision(doc: StaffDocument, onSaved: (savedMessage: string) => void) {
  const api = useAwsApi();
  const [reason, setReason] = useState("");
  const [rejecting, setRejecting] = useState(false);
  const [state, setState] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const key = useRef(newIdempotencyKey());
  async function decide(choice: "verified" | "rejected") {
    if (choice === "rejected" && !reason.trim()) return setState({ busy: false, error: "Reason missing. Enter why it is rejected, so the person knows what to fix." });
    setState({ busy: true, error: null });
    try {
      await api.post(`/v1/document-versions/${encodeURIComponent(doc.latestVersionId!)}/review`, { decision: choice, reason: reason.trim() || null }, { idempotencyKey: key.current });
      key.current = newIdempotencyKey();
      setState({ busy: false, error: null });
      setRejecting(false);
      setReason("");
      onSaved(choice === "verified" ? "Changes saved. Approved: your name and the time are recorded." : "Changes saved. Rejected: the reason is recorded and the person can upload a replacement.");
    } catch (cause) {
      setState({ busy: false, error: message(cause, "The review was not saved. Try again.") });
    }
  }
  return { reason, setReason, rejecting, setRejecting, busy: state.busy, error: state.error, approve: () => decide("verified"), reject: () => decide("rejected") };
}

/** Approve or reject on the profile, through the same server call and rules as the Documents page. */
export function RowReview({ doc, onSaved }: { doc: StaffDocument; onSaved: (message: string) => void }) {
  const review = useReviewDecision(doc, onSaved);
  return (
    <>
      {review.rejecting ? (
        <form onSubmit={(e) => { e.preventDefault(); void review.reject(); }} className="flex flex-wrap items-end gap-2">
          <label className="text-sm font-medium">
            Reason for rejecting (required)
            <input value={review.reason} maxLength={1000} onChange={(e) => review.setReason(e.target.value)} className="mt-0.5 block min-h-11 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm md:min-h-0" />
          </label>
          <button type="submit" disabled={review.busy} className={actionBtn}>{review.busy ? "Saving…" : "Save rejection"}</button>
          <button type="button" className={actionBtn} onClick={() => { review.setRejecting(false); review.setReason(""); }}>Keep</button>
        </form>
      ) : (
        <>
          <button type="button" disabled={review.busy} onClick={() => void review.approve()} className={actionBtnPrimary}>{review.busy ? "Saving…" : "Approve"}</button>
          <button type="button" disabled={review.busy} onClick={() => review.setRejecting(true)} className={actionBtn}>Reject</button>
        </>
      )}
      {review.error ? <p role="alert" className="basis-full text-sm text-red-700">{review.error}</p> : null}
    </>
  );
}

function DocumentRows({ d, canManage, canUpload, canReviewOwn, canReview, refresh }: { d: StaffDocument; canManage: boolean; canUpload: boolean; canReviewOwn: boolean; canReview: boolean; refresh: () => void }) {
  const { t, cg } = useCgT();
  const [mode, setMode] = useState<"upload" | "cancel" | null>(null);
  // Shown until the next action so a saved upload or decision is never silent (the status chip also changes on refresh).
  const [saved, setSaved] = useState<string | null>(null);
  const review = useReviewDecision(d, (m) => { setSaved(m); refresh(); });
  const line = cg ? cgDateLine(t, d) : documentDateLine(d);
  const status = cg ? { ...documentStatusLabel(d), label: cgStatusLabel(t, d) } : documentStatusLabel(d);
  const uploadLabel = d.latestVersionId ? t("cg.shell.docs.replace") : canManage ? "Upload for them" : t("cg.shell.docs.upload");
  const awaiting = canManage && d.latestReviewStatus === "awaiting_review";
  const reviewable = awaiting && canReview && !(d.latestUploadedByMe && !canReviewOwn);
  const btn = actionBtn;
  const hasExtra = !!(saved || review.error || mode || (reviewable && review.rejecting) || (d.latestReviewStatus === "rejected" && d.latestRejectionReason) || (awaiting && (!canReview || d.latestUploadedByMe)));
  return (
    <tbody className="border-t border-og-line">
      <tr className="block align-top md:table-row">
        <th scope="row" className="block py-0.5 pr-2 text-left font-normal md:table-cell">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <p className="font-semibold text-og-ink">{d.documentTypeName}</p>
            {canManage ? <p className="text-sm text-og-sub">{d.personName}</p> : null}
            <details className="group min-w-0 text-xs">
              <summary className="inline-flex min-h-6 cursor-pointer list-none items-center font-semibold text-og-link underline [@media(pointer:coarse)]:min-h-11 [&::-webkit-details-marker]:hidden focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-og-accent">{t("cg.shell.docs.details")}</summary>
            <dl className="mt-1 space-y-0.5 text-xs text-og-sub">
              {line ? <div><dt className="inline font-semibold text-og-ink">{t("cg.shell.docs.date")}</dt><dd className="inline">{line}</dd></div> : null}
              {d.latestUploadedAt ? <div><dt className="inline font-semibold text-og-ink">{t("cg.shell.docs.uploaded")}</dt><dd className="inline">{t("cg.shell.docs.uploadedVersion", { version: d.latestVersionNumber ?? "", when: formatDateTime(d.latestUploadedAt) })}</dd></div> : null}
              {d.reviewedByName && d.reviewedAt ? <div><dt className="inline font-semibold text-og-ink">{t("cg.shell.docs.reviewed")}</dt><dd className="inline">{d.reviewedByName}, {formatDateTime(d.reviewedAt)}</dd></div> : null}
              {d.currencyStatus === "expiring" && d.reminderStage ? <div><dt className="inline font-semibold text-og-ink">{t("cg.shell.docs.reminder")}</dt><dd className="inline">{t("cg.shell.docs.reminderText", { days: d.reminderStage })}</dd></div> : null}
              {d.currencyStatus === "no_expiry_required" ? <div>{t("cg.shell.docs.noExpiry")}</div> : null}
              {!d.latestUploadedAt && !line ? <div>{t("cg.shell.docs.nothingUploaded")}</div> : null}
              <div>{t("cg.shell.docs.earlierKept")}</div>
              <div>{t("cg.shell.docs.approvalNote")}</div>
            </dl>
            </details>
          </div>
        </th>
        <td className="block pb-1 md:table-cell md:py-1 md:pr-2"><StatusChip tone={status.tone}>{status.label}</StatusChip></td>
        <td className="block pb-1 md:table-cell md:py-1">
          <div className="flex flex-wrap items-center gap-2 md:justify-end">
            {reviewable && !review.rejecting ? <button type="button" disabled={review.busy} onClick={() => { setSaved(null); void review.approve(); }} className={actionBtnPrimary}>{review.busy ? "Saving…" : "Approve"}</button> : null}
            {reviewable && !review.rejecting ? <button type="button" disabled={review.busy} onClick={() => { setSaved(null); review.setRejecting(true); }} className={btn}>Reject</button> : null}
            {d.latestVersionId ? <OpenFileButton versionId={d.latestVersionId} /> : null}
            {canManage && !d.latestVersionId ? <button type="button" aria-expanded={mode === "cancel"} onClick={() => { setSaved(null); setMode(mode === "cancel" ? null : "cancel"); }} className={btn}>Cancel request</button> : null}
            {canUpload ? <button type="button" aria-expanded={mode === "upload"} onClick={() => { setSaved(null); setMode(mode === "upload" ? null : "upload"); }} className={btn}>{mode === "upload" ? t("cg.shell.docs.cancel") : uploadLabel}</button> : null}
          </div>
        </td>
      </tr>
      {hasExtra ? <tr>
        <td colSpan={3} className="pb-1">
          {d.latestReviewStatus === "rejected" && d.latestRejectionReason ? <p className="text-sm text-amber-900">{t("cg.shell.docs.rejected", { reason: d.latestRejectionReason })}</p> : null}
          {awaiting && !canReview ? <HelpLine>Required CPR and TB records need Administrator verification. Review controls appear only after the requirement rules are loaded.</HelpLine> : null}
          {reviewable && d.latestUploadedByMe ? <HelpLine>You uploaded this version. Your approval is recorded as an Administrator self-review.</HelpLine> : null}
          {awaiting && canReview && d.latestUploadedByMe && !canReviewOwn ? <p className="rounded-lg bg-og-page p-2 text-sm text-og-sub">You uploaded this version, so the Administrator or another manager must review it.</p> : null}
          {mode === "upload" ? <UploadForm doc={d} onDone={(m) => { setMode(null); setSaved(m); refresh(); }} /> : null}
          {mode === "cancel" ? <CancelRequestForm doc={d} onClose={() => setMode(null)} onDone={(m) => { setMode(null); setSaved(m); refresh(); }} /> : null}
          {reviewable && review.rejecting ? (
            <form onSubmit={(e) => { e.preventDefault(); void review.reject(); }} className="mt-1 flex flex-wrap items-end gap-2 rounded-md bg-slate-50 p-2">
              <label className="min-w-[12rem] flex-1 text-sm font-medium text-slate-700">
                Reason for rejecting (required)
                <input value={review.reason} maxLength={1000} onChange={(e) => review.setReason(e.target.value)} className="mt-0.5 block w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm" />
              </label>
              <Button type="submit" className="min-h-[44px] md:min-h-[32px]" disabled={review.busy}>{review.busy ? "Saving…" : "Save rejection"}</Button>
              <button type="button" className={btn} onClick={() => { review.setRejecting(false); review.setReason(""); }}>Cancel</button>
            </form>
          ) : null}
          {review.error ? <p role="alert" className="mt-1 text-sm text-red-700">{review.error}</p> : null}
          {saved ? <p role="status" className="mt-1 text-sm font-medium text-emerald-800" data-testid="document-saved">{saved}</p> : null}
        </td>
      </tr> : null}
    </tbody>
  );
}

function RequestForm({ types, people, onDone }: { types: DocumentType[]; people: Person[]; onDone: () => void }) {
  const api = useAwsApi();
  const { activeOrganizationId } = useOrganization();
  const [person, setPerson] = useState("");
  const [type, setType] = useState("");
  const [due, setDue] = useState("");
  const [state, setState] = useState<{ busy: boolean; error: string | null; done: boolean }>({ busy: false, error: null, done: false });
  const key = useRef(newIdempotencyKey());
  const dirty = person !== "" || type !== "" || due !== "";
  useUnsavedChanges(dirty);
  async function submit() {
    if (!person || !type) return setState({ busy: false, error: "Choose a person and a document type.", done: false });
    setState({ busy: true, error: null, done: false });
    try {
      await api.post("/v1/documents/requests", { organizationId: activeOrganizationId, caregiverRecordId: person, documentTypeId: type, dueOn: due || null }, { idempotencyKey: key.current });
      key.current = newIdempotencyKey();
      setPerson(""); setType(""); setDue("");
      setState({ busy: false, error: null, done: true });
      onDone();
    } catch (cause) {
      setState({ busy: false, error: saveFailed(cause), done: false });
    }
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); void submit(); }} className="flex flex-wrap items-end gap-2">
      <div className="text-sm font-medium text-slate-700">
        <label htmlFor="doc-request-person">Person</label>
        <select id="doc-request-person" value={person} onChange={(e) => setPerson(e.target.value)} className="mt-0.5 block rounded-lg border border-slate-200 bg-og-card px-2.5 py-1.5 text-sm">
          <option value="">Choose…</option>
          {people.map((p) => <option key={p.caregiverRecordId} value={p.caregiverRecordId}>{p.displayName}</option>)}
        </select>
      </div>
      <div className="text-sm font-medium text-slate-700">
        <label htmlFor="doc-request-type">Document</label>
        <select id="doc-request-type" value={type} onChange={(e) => setType(e.target.value)} className="mt-0.5 block rounded-lg border border-slate-200 bg-og-card px-2.5 py-1.5 text-sm">
          <option value="">Choose…</option>
          {types.filter((t) => t.isActive).map((t) => <option key={t.documentTypeId} value={t.documentTypeId}>{t.name}</option>)}
        </select>
      </div>
      <label className="text-xs font-medium text-slate-700">
        Due date (optional)
        <input type="date" value={due} onChange={(e) => setDue(e.target.value)} className="mt-0.5 block rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm" />
      </label>
      <Button type="submit" disabled={state.busy || !dirty}>{state.busy ? "Saving..." : "Request document"}</Button>
      <UnsavedNote show={dirty && !state.busy} />
      {state.error ? <p role="alert" className="w-full text-sm text-red-700">{state.error}</p> : null}
      {state.done ? <p role="status" className="w-full text-sm text-emerald-800">Changes saved. It appears in their My documents.</p> : null}
    </form>
  );
}

/** Reminder days before expiry: the agency default and per-type overrides (0033). Screens only: nothing is emailed or texted. */
function ReminderDaysForm({ types, onDone }: { types: DocumentType[]; onDone: () => void }) {
  const api = useAwsApi();
  const { activeOrganizationId } = useOrganization();
  const [typeId, setTypeId] = useState("");
  const [text, setText] = useState("");
  const [state, setState] = useState<{ busy: boolean; error: string | null; done: string | null }>({ busy: false, error: null, done: null });
  const key = useRef(newIdempotencyKey());
  const expiring = types.filter((t) => t.requiresExpiry);
  const dirty = typeId !== "" || text !== "";
  useUnsavedChanges(dirty);
  async function save() {
    const days = text.trim() === "" && typeId ? null : parseReminderDays(text);
    if (days === null && !(text.trim() === "" && typeId)) {
      return setState({ busy: false, error: "Enter 1 to 8 different whole numbers of days from 1 to 365, for example 90, 60, 30, 14, 7.", done: null });
    }
    setState({ busy: true, error: null, done: null });
    try {
      await api.post("/v1/document-reminder-days", { organizationId: activeOrganizationId, documentTypeId: typeId || null, days }, { idempotencyKey: key.current });
      key.current = newIdempotencyKey();
      setState({ busy: false, error: null, done: days ? `Changes saved. ${days.join(", ")} days.` : "Changes saved. This type uses the agency default." });
      setText(""); setTypeId("");
      onDone();
    } catch (cause) {
      setState({ busy: false, error: saveFailed(cause), done: null });
    }
  }
  return (
    <div className="space-y-2 border-t border-slate-100 pt-3">
      <div className="flex items-center gap-1.5"><h2 className="text-sm font-semibold text-slate-900">Reminder days before expiry</h2><InfoTip label="About Reminder days before expiry">These days decide when a document shows as Expiring (within the largest number) and what Action needed shows. Ogevia does not send email or text reminders.</InfoTip></div>
      {expiring.length > 0 ? (
        <ul className="space-y-1 text-xs text-slate-700">
          {expiring.map((t) => (
            <li key={t.documentTypeId}>{t.name}: {(t.reminderDays ?? []).join(", ")} days{t.usesAgencyDefault ? " (agency default)" : ""}</li>
          ))}
        </ul>
      ) : null}
      <form onSubmit={(e) => { e.preventDefault(); void save(); }} className="flex flex-wrap items-end gap-2">
        <label className="text-xs font-medium text-slate-700">
          Applies to
          <select value={typeId} onChange={(e) => setTypeId(e.target.value)} className="mt-0.5 block rounded-lg border border-slate-200 bg-og-card px-2.5 py-1.5 text-sm">
            <option value="">Agency default</option>
            {expiring.map((t) => <option key={t.documentTypeId} value={t.documentTypeId}>{t.name}</option>)}
          </select>
        </label>
        <label className="text-xs font-medium text-slate-700">
          Days (e.g. 90, 60, 30, 14, 7)
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder={typeId ? "blank = agency default" : "90, 60, 30, 14, 7"} className="mt-0.5 block rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm" />
        </label>
        <Button type="submit" variant="secondary" disabled={state.busy || !dirty}>{state.busy ? "Saving..." : "Save reminder days"}</Button>
        <UnsavedNote show={dirty && !state.busy} />
      </form>
      {state.error ? <p role="alert" className="text-sm text-red-700">{state.error}</p> : null}
      {state.done ? <p role="status" className="text-sm text-emerald-800">{state.done}</p> : null}
    </div>
  );
}

function TypesForm({ types, onDone }: { types: DocumentType[]; onDone: () => void }) {
  const api = useAwsApi();
  const { activeOrganizationId } = useOrganization();
  const [name, setName] = useState("");
  const [requiresExpiry, setRequiresExpiry] = useState(false);
  const [state, setState] = useState<{ busy: boolean; error: string | null; done?: string }>({ busy: false, error: null });
  const key = useRef(newIdempotencyKey());
  const addDirty = name !== "" || requiresExpiry;
  async function submit() {
    if (name.trim().length < 2) return setState({ busy: false, error: "Enter a document type name." });
    setState({ busy: true, error: null });
    try {
      await api.post("/v1/document-types", { organizationId: activeOrganizationId, name: name.trim(), requiresExpiry }, { idempotencyKey: key.current });
      key.current = newIdempotencyKey();
      const added = name.trim();
      setName("");
      setRequiresExpiry(false);
      setState({ busy: false, error: null, done: `Changes saved. ${added} added.` });
      onDone();
    } catch (cause) {
      setState({ busy: false, error: saveFailed(cause) });
    }
  }
  const [retiring, setRetiring] = useState<DocumentType | null>(null);
  const [retireReason, setRetireReason] = useState("");
  const [retireState, setRetireState] = useState<{ busy: boolean; error: string | null; done: string | null }>({ busy: false, error: null, done: null });
  useUnsavedChanges(addDirty || retireReason !== "");
  async function retire() {
    if (!retiring) return;
    if (retireReason.trim().length < 3) return setRetireState({ busy: false, error: "Give a reason (at least 3 characters).", done: null });
    setRetireState({ busy: true, error: null, done: null });
    try {
      await api.post(`/v1/document-types/${encodeURIComponent(retiring.documentTypeId)}/retire`, { organizationId: activeOrganizationId, reason: retireReason.trim() });
      setRetireState({ busy: false, error: null, done: `Changes saved. ${retiring.name} is retired and can no longer be requested. Existing records are kept.` });
      setRetiring(null);
      setRetireReason("");
      onDone();
    } catch (cause) {
      setRetireState({ busy: false, error: cleanupMessage(cause, "The type was not retired."), done: null });
    }
  }
  const active = types.filter((t) => t.isActive);
  const retired = types.filter((t) => !t.isActive);
  return (
    <div className="space-y-3">
      <ul className="flex flex-wrap gap-2" aria-label="Document types">
        {active.map((t) => (
          <li key={t.documentTypeId} className="flex items-center gap-1 rounded-full border border-slate-200 bg-og-card px-3 py-1 text-xs text-slate-700">
            {t.name}{t.requiresExpiry ? " · expiry required" : ""}
            <button type="button" className="ml-1 font-semibold text-og-link underline" aria-label={`Retire ${t.name}`} onClick={() => { setRetiring(t); setRetireReason(""); setRetireState({ busy: false, error: null, done: null }); }}>Retire</button>
          </li>
        ))}
        {active.length === 0 ? <li className="text-sm text-slate-500">No document types yet.</li> : null}
      </ul>
      {retired.length > 0 ? <p className="text-xs text-og-sub">Retired (cannot be requested): {retired.map((t) => t.name).join(", ")}</p> : null}
      {retiring ? (
        <form onSubmit={(e) => { e.preventDefault(); void retire(); }} className="flex flex-wrap items-end gap-2 rounded-md bg-slate-50 p-2" aria-label={`Retire ${retiring.name}`}>
          <p className="basis-full text-sm text-og-ink">Retire <strong>{retiring.name}</strong>? It can no longer be requested. Cancel its open requests first. The type used for CPR or TB cannot be retired.</p>
          <label className="min-w-[12rem] flex-1 text-sm font-medium text-slate-700">
            Reason (required)
            <input value={retireReason} maxLength={500} onChange={(e) => setRetireReason(e.target.value)} className="mt-0.5 block w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm" />
          </label>
          <Button type="submit" variant="secondary" disabled={retireState.busy || retireReason === ""}>{retireState.busy ? "Saving..." : "Retire type"}</Button>
          <button type="button" className={actionBtn} onClick={() => { setRetiring(null); setRetireReason(""); }}>Keep type</button>
          <UnsavedNote show={retireReason !== "" && !retireState.busy} />
        </form>
      ) : null}
      {retireState.error ? <p role="alert" className="text-sm text-red-700">{retireState.error}</p> : null}
      {retireState.done ? <p role="status" className="text-sm text-emerald-800">{retireState.done}</p> : null}
      <form onSubmit={(e) => { e.preventDefault(); void submit(); }} className="flex flex-wrap items-end gap-2">
        <label className="text-xs font-medium text-slate-700">
          New type
          <input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="e.g. CPR card" className="mt-0.5 block rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm" />
        </label>
        <label className="flex min-h-[44px] items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" className="h-5 w-5" checked={requiresExpiry} onChange={(e) => setRequiresExpiry(e.target.checked)} />
          Has an expiry date (use the date on the certificate)
        </label>
        <Button type="submit" variant="secondary" disabled={state.busy || !addDirty}>{state.busy ? "Saving..." : "Add type"}</Button>
        <UnsavedNote show={addDirty && !state.busy} />
        {state.error ? <p role="alert" className="w-full text-sm text-red-700">{state.error}</p> : null}
        {state.done && !addDirty ? <p role="status" className="w-full text-sm text-emerald-800">{state.done}</p> : null}
      </form>
    </div>
  );
}

/**
 * Documents & Compliance (AWS TEST, 0021). Managers request, review and
 * configure; caregivers see and upload only their own requested documents.
 */
export function DocumentsPage() {
  const { t } = useCgT();
  const api = useAwsApi();
  const queryClient = useQueryClient();
  const { activeOrganizationId, hasPermission } = useOrganization();
  const canRead = hasPermission("documents.read");
  const canManage = hasPermission("documents.manage");
  const canOwn = hasPermission("documents.manage_own");
  const canVerifyRequired = hasPermission("documents.requirements.manage");
  const requirementRules = useQuery({
    queryKey: ["document-requirements", activeOrganizationId],
    queryFn: async () => (await api.get<{ setup: { requirements: { documentTypeId: string | null }[] } }>("/v1/document-requirements", { organizationId: activeOrganizationId })).setup.requirements,
    enabled: !!activeOrganizationId && canManage && !canVerifyRequired,
  });
  const docs = useQuery({
    queryKey: ["aws-documents", activeOrganizationId],
    queryFn: async () => (await api.get<{ documents: StaffDocument[] }>("/v1/documents", { organizationId: activeOrganizationId })).documents,
    enabled: !!activeOrganizationId && (canRead || canOwn),
  });
  const types = useQuery({
    queryKey: ["aws-document-types", activeOrganizationId],
    queryFn: async () => (await api.get<{ types: DocumentType[] }>("/v1/document-types", { organizationId: activeOrganizationId })).types,
    enabled: !!activeOrganizationId && canManage,
  });
  const people = useQuery({
    queryKey: ["aws-document-people", activeOrganizationId],
    queryFn: async () => (await api.get<{ people: Person[] }>("/v1/documents/people", { organizationId: activeOrganizationId })).people,
    enabled: !!activeOrganizationId && canManage,
  });
  const overview = useAttentionOverview();
  const [filter, setFilter] = useState<DocumentFilter>("all");
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["aws-documents"] });
    void queryClient.invalidateQueries({ queryKey: ["aws-document-types"] });
    void queryClient.invalidateQueries({ queryKey: ["aws-document-alerts"] });
    void queryClient.invalidateQueries({ queryKey: ["attention-overview"] });
    // The same document is also summarised on the caregiver profile, the Care Team Required documents block and the readiness and compliance views: refresh them with the list so no screen keeps showing the old state for the 30 s cache time.
    for (const key of ["document-readiness", "caregiver-readiness", "caregiver-compliance", "compliance-holds", "aws-caregivers", "aws-attention"]) void queryClient.invalidateQueries({ queryKey: [key] });
  };

  const list = docs.data ?? [];
  const filtered = canRead ? list.filter((d) => matchesFilter(d, filter)) : list;
  const STATUS_RANK: Record<StaffDocument["displayStatus"], number> = { overdue: 0, expired: 1, rejected: 2, awaiting_review: 3, requested: 4, expiring: 5, verified: 6 };
  const { rows: shown, sort: docSort } = useSortedRows(filtered, {
    document: { get: (d) => d.documentTypeName },
    caregiver: { get: (d) => d.personName },
    status: { get: (d) => STATUS_RANK[d.displayStatus], kind: "number" },
    updated: { get: (d) => d.latestUploadedAt ?? d.dueOn, kind: "date" },
  });

  if (!canRead && !canOwn) return <p className="text-sm text-og-sub">You do not have access to documents.</p>;

  const counts = { all: list.length, overdue: list.filter(isOverdue).length, due_soon: list.filter(isDueSoon).length, to_review: list.filter(isToReview).length };
  const FILTERS: { key: DocumentFilter; label: string }[] = [{ key: "all", label: "All" }, { key: "overdue", label: "Overdue" }, { key: "due_soon", label: "Due soon" }, ...(canManage ? [{ key: "to_review" as const, label: "To review" }] : [])];
  const holds = overview.data?.documents?.caregiversOnHold ?? 0;
  const pending = overview.data?.documents?.caregiversWithPendingRequirements ?? 0;

  return (
    <div className="space-y-3">
      {canManage ? <LeaveGuard page="this page" /> : null}
      <PageHeader
        title={canRead ? "Documents & compliance" : t("cg.shell.docs.title")}
        lead={canRead ? "Staff credentials and their status. Uploaded is not verified until someone reviews it." : t("cg.shell.docs.lead")}
      />

      {canRead && shown.length > 0 ? <ExportMenu basename="documents" sheet="Documents" rows={shown.map((d) => ({ caregiver: d.personName, document: d.documentTypeName, status: d.displayStatus.replace(/_/g, " "), review: (d.reviewState ?? "").replace(/_/g, " "), currency: (d.currencyStatus ?? "").replace(/_/g, " "), issued: d.issuedOn ?? "", expires: d.verifiedExpiresOn ?? d.expiresOn ?? "", due: d.dueOn ?? "", daysUntil: d.daysUntil ?? "", uploaded: d.latestUploadedAt ?? "" }))}
        columns={[["Caregiver", "caregiver"], ["Document", "document"], ["Status", "status"], ["Review", "review"], ["Currency", "currency"], ["Issued", "issued"], ["Expires", "expires"], ["Due", "due"], ["Days until", "daysUntil"], ["Last uploaded", "uploaded"]]} /> : null}
      {canRead && (holds > 0 || pending > 0) ? (
        <p role="status" className="flex flex-wrap items-center gap-x-3 rounded-og border border-amber-600 bg-amber-50 px-2.5 py-1.5 text-sm text-amber-900" data-testid="compliance-strip">
          <span><span aria-hidden="true">▲ </span>{holds > 0 ? `${holds} ${holds === 1 ? "caregiver is" : "caregivers are"} on a compliance hold` : null}{holds > 0 && pending > 0 ? " · " : null}{pending > 0 ? `${pending} with requirements pending` : null}</span>
          <Link className="inline-flex min-h-[44px] items-center font-semibold underline md:min-h-[32px]" to="/compliance">Review compliance</Link>
        </p>
      ) : null}

      {canManage ? (
        <Disclosure summary="Request a document" className="rounded-og border border-og-line bg-og-card px-3">
          <RequestForm types={types.data ?? []} people={people.data ?? []} onDone={refresh} />
        </Disclosure>
      ) : null}

      {canRead ? (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Show">
          {FILTERS.map((f) => (
            <button key={f.key} type="button" aria-pressed={filter === f.key} onClick={() => setFilter(f.key)} className={`min-h-[44px] rounded-lg px-3 text-sm font-medium md:min-h-[32px] ${filter === f.key ? "bg-og-accent text-og-on-accent" : "border border-og-line text-og-ink hover:bg-og-page"}`}>
              {f.label} <span className="font-og-mono tabular-nums">{counts[f.key]}</span>
            </button>
          ))}
        </div>
      ) : null}

      {docs.isLoading ? <p className="text-sm text-slate-500">{t("common.loading")}</p> : null}
      {docs.isError ? <p role="alert" className="text-sm text-red-700">{(docs.error as Error).message}</p> : null}
      {!docs.isLoading && !docs.isError && shown.length === 0 ? (
        <p className="text-sm text-og-sub">{canRead ? (filter === "all" ? "No documents have been requested or uploaded yet. When a required document is added it appears here with its status." : "No documents match this filter.") : t("cg.shell.docs.noneRequested")}</p>
      ) : null}
      {shown.length > 0 ? (
      <>
      <MobileSortControl sort={docSort} className="pb-2" options={[
        { column: "document", label: t("cg.shell.docs.colDocument") }, ...(canManage ? [{ column: "caregiver" as const, label: "Caregiver" }] : []),
        { column: "updated", label: t("cg.shell.docs.colLastUpload"), kind: "date" as const }, { column: "status", label: t("cg.shell.docs.colStatus"), kind: "number" as const },
      ]} />
      <table className="w-full text-sm" aria-label={t("cg.shell.docs.tableLabel")}>
        <thead>
          <tr className="hidden text-left text-xs uppercase tracking-wide text-og-sub md:table-row">
            <th scope="col" className="py-0.5 pr-2 font-semibold" aria-sort={docSort.key === "document" || docSort.key === "caregiver" ? (docSort.dir === "asc" ? "ascending" : "descending") : "none"}>
              <span className="flex flex-wrap items-center gap-x-3">
                <SortButton sort={docSort} column="document">{t("cg.shell.docs.colDocument")}</SortButton>
                {canManage ? <SortButton sort={docSort} column="caregiver">Caregiver</SortButton> : null}
                <SortButton sort={docSort} column="updated" kind="date">{t("cg.shell.docs.colLastUpload")}</SortButton>
              </span>
            </th>
            <SortTh sort={docSort} column="status" kind="number" className="py-0.5 pr-2">{t("cg.shell.docs.colStatus")}</SortTh>
            <th scope="col" className="py-1 text-right font-semibold">{t("cg.shell.docs.colAction")}</th>
          </tr>
        </thead>
        {shown.map((d) => (
          <DocumentRows key={d.documentId} d={d} canManage={canManage} canUpload={canManage || canOwn} canReviewOwn={hasPermission("documents.review_own")} canReview={canVerifyRequired || (!!requirementRules.data && !requirementRules.data.some((r) => r.documentTypeId === d.documentTypeId))} refresh={refresh} />
        ))}
      </table>
      </>
      ) : null}

      {canManage ? (
        <Disclosure summary="Document types and reminder days" className="rounded-og border border-og-line bg-og-card px-3">
          <div className="space-y-3 pb-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-og-sub"><span>Expiry and reminders</span><InfoTip label="Help">Set expiry only where the document has one. Reminder periods follow your agency's own requirements.</InfoTip></div>
            <TypesForm types={types.data ?? []} onDone={refresh} />
            <ReminderDaysForm types={types.data ?? []} onDone={refresh} />
          </div>
        </Disclosure>
      ) : null}
    </div>
  );
}
