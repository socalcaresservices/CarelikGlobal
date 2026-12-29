// Visit verification reports (0124): exceptions, checked out without a signature, the time and signature register, corrections and audit, payroll and billing review, and the
// home label inventory. Staff only; every list is read from the server with the caller's own permissions, so a row that is on screen is a row the person may see. Rows never hold a
// signature image, a precise GPS position or a signing link, so neither the screen nor the CSV can show them.
import { RecordOffice } from "./record-office";
import { useHeaderOfficeOnly } from "./office-access-data";
import { Fragment, useState } from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@carelik/ui";
import { newIdempotencyKey } from "@/lib/sv-backend";
import { useIsDesktop } from "@/lib/use-is-desktop";
import { useOrganization } from "@/providers/organization-provider";
import { useAwsApi } from "./aws-workspace";
import { LabelInventory } from "./home-labels-panel";
import { VisitsEvvTabs } from "./visits-evv-tabs";
import { tabForReport } from "./visits-evv-model";
import { FamilySigningPanel } from "./family-signing-panel";
import { useHomeLabelsAvailable } from "./home-labels-data";
import { exportRows } from "./report-export";
import { useOffices } from "./offices-data";
import { ClientCell, CaregiverCell } from "./report-cells";
import { isoLike, reportDate, reportDateTime, reportTime, reportTimeRange } from "./report-format";
import { InfoTip } from "./ui/info-tip";
import { HelpLine } from "./ui/help-line";

type Row = Record<string, unknown>;
interface ReportDef { key: string; title: string; hint: string; columns: Array<[string, string]>; statuses?: Array<[string, string]> }
const REPORTS: ReportDef[] = [
  { key: "visit_exceptions", title: "Visit exceptions", hint: "Missing or failed punches, overdue clock-outs, location issues, overlaps, disputed signatures and correction requests.",
    columns: [["Opened", "openedAt"], ["Age (hours)", "ageHours"], ["Kind", "kind"], ["Status", "status"], ["Caregiver", "caregiverName"], ["Client", "clientName"], ["Client code", "clientCode"], ["Service", "serviceName"], ["Scheduled start", "scheduledStart"], ["Scheduled end", "scheduledEnd"], ["Actual in", "actualTimeIn"], ["Actual out", "actualTimeOut"], ["Reviewer", "reviewerName"], ["Resolved", "resolvedAt"], ["Resolution", "resolution"]],
    statuses: [["open", "Open"], ["in_review", "In review"], ["resolved", "Resolved"], ["dismissed", "Dismissed"]] },
  { key: "unsigned_checkouts", title: "Checked out without signature", hint: "Actual checkout is saved. These visits still need a valid signature. A late signature clears this list only; time and billing are not changed by it.",
    columns: [["Visit", "visitNumber"], ["Date", "serviceDate"], ["Caregiver", "caregiverName"], ["Client", "clientName"], ["Client code", "clientCode"], ["Checked out", "checkoutAt"], ["Pending (hours)", "pendingHours"], ["Reason", "reason"], ["Last request", "lastRequestAt"], ["Delivery", "lastDelivery"], ["Owner", "ownerName"]] },
  { key: "time_signature_register", title: "Visit time and signature register", hint: "Scheduled and actual times, punch method, expected location, location results and signature status.",
    columns: [["Visit", "visitNumber"], ["Date", "serviceDate"], ["Caregiver", "caregiverName"], ["Client", "clientName"], ["Client code", "clientCode"], ["Service", "serviceName"], ["Scheduled start", "scheduledStart"], ["Scheduled end", "scheduledEnd"], ["Actual in", "actualTimeIn"], ["Actual out", "actualTimeOut"], ["Punch in", "punchInMethod"], ["Punch out", "punchOutMethod"], ["Expected start", "expectedStart"], ["Expected end", "expectedEnd"], ["Location in", "locationIn"], ["Location out", "locationOut"], ["Signature", "signatureStatus"], ["Signature method", "signatureMethod"], ["Signed", "signedAt"], ["Visit status", "visitStatus"]],
    statuses: [["awaiting_signature", "Awaiting signature"], ["signed", "Signed"], ["administrator_review", "Needs review"]] },
  { key: "corrections_audit", title: "Corrections and audit", hint: "Original and revised values, who asked, who approved, why, whether a new signature is required, and label changes.",
    columns: [["When", "occurredAt"], ["Kind", "kind"], ["Subject", "subject"], ["Requested by", "requester"], ["Approved by", "approver"], ["Reason", "reason"], ["New signature", "needsResigning"], ["Location decision", "locationDecision"]] },
  { key: "billing_review", title: "Payroll and billing review", hint: "Recorded and reviewed minutes with signature and exception status shown separately. A billing hold appears only where your agency turned one on.",
    columns: [["Visit", "visitNumber"], ["Date", "serviceDate"], ["Caregiver", "caregiverName"], ["Client", "clientName"], ["Client code", "clientCode"], ["Recorded (min)", "recordedMinutes"], ["Reviewed (min)", "reviewedMinutes"], ["Billable (min)", "billableMinutes"], ["Open exceptions", "openExceptions"], ["Signature", "signatureStatus"], ["Billing hold", "billingHold"]] },
  { key: "label_inventory", title: "Home stickers (register and print)", hint: "Register new stickers, print or program them, and see every sticker with its status. Client names and addresses are not shown here.", columns: [] },
];
const WORDS: Record<string, string> = { missing_punch: "Missing punch", failed_punch: "Punch not saved", overdue_clock_out: "Overdue clock-out", location_issue: "Location issue", overlap: "Overlap", disputed_signature: "Disputed signature", correction_request: "Correction request",
  within_range: "Within range", outside_range: "Outside range", unavailable: "Unavailable", low_accuracy: "Low accuracy", direct_required: "Direct confirmation needed", pending: "Pending", signed: "Signed", not_yet_due: "Not due yet",
  off_site_checkout: "Off-site checkout", signing_later: "Signing later", client_unavailable: "Client unavailable", declined: "Declined", times_corrected: "Times corrected", at_checkout: "At checkout",
  link_copied: "Link copied", request_created: "Link created", email_queued: "Email queued", delivery_failed: "Delivery failed", link_revoked: "Link revoked", time_correction: "Time correction", punch_correction: "Missed-punch correction", label_change: "Label change" };
function show(key: string, v: unknown): string {
  if (v === null || v === undefined || v === "") return "";
  if (typeof v === "boolean") return v ? "Yes" : "No";
  // Any date or timestamp is shown as "Dec 21, 2026" / "Dec 21, 2026 11:00 AM" in the agency's time zone, whatever the column is called.
  if (isoLike(v)) return /^\d{4}-\d{2}-\d{2}$/.test(v) ? reportDate(v) : reportDateTime(v);
  if (typeof v === "string") return WORDS[v] ?? v.replace(/_/g, " ");
  return String(v);
}

type Row2 = Row;
interface ViewCol { h: string; render: (r: Row2) => React.ReactNode; nowrap?: boolean }
const word = (v: unknown) => (typeof v === "string" ? WORDS[v] ?? v.replace(/_/g, " ") : "");
const cap = (v: string) => (v ? v.charAt(0).toUpperCase() + v.slice(1) : v);
const client = (r: Row2) => <><ClientCell name={r.clientName} code={r.clientCode} duplicate={r.duplicateName} /><RecordOffice code={typeof r.clientCode === "string" ? r.clientCode : null} /></>;
const caregiver = (r: Row2) => <CaregiverCell name={r.caregiverName} duplicate={r.caregiverDuplicateName} />;
/** An actual punch: the time; the date is added only when it is not the service date, so a visit across midnight is not misread. */
const punch = (r: Row2, k: string) => {
  const v = r[k]; if (!v) return <span className="text-slate-500">—</span>;
  const same = !r.serviceDate || reportDate(r.serviceDate) === reportDate(v);
  return <span>{reportTime(v)}{same ? null : <span className="ml-1 text-xs text-slate-600">{reportDate(v)}</span>}</span>;
};
const sigWords: Record<string, string> = { signed: "Signed", awaiting_signature: "Awaiting signature", administrator_review: "Needs review", draft: "Draft" };
const sigTone = (v: unknown) => (v === "signed" ? "bg-emerald-100 text-emerald-900" : v === "administrator_review" ? "bg-amber-100 text-amber-900" : "bg-slate-200 text-slate-900");
const chip = (text: string, tone: string) => <span className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${tone}`}>{text}</span>;
/** Where a row opens: its visit when there is one, otherwise its shift on the Schedule (which carries the shift's own actions). Nothing here is a new record. */
const recordLink = (r: Row): string | null => {
  if (typeof r.visitId === "string" && r.visitId) return `/visits/${r.visitId}`;
  if (typeof r.shiftId === "string" && r.shiftId) return `/schedule?shift=${r.shiftId}${typeof r.scheduledStart === "string" ? `&at=${encodeURIComponent(r.scheduledStart)}` : ""}`;
  return null;
};
/** "Being reviewed" is a person looking at it; it is NOT a correction. Only Resolve or Dismiss closes an exception. */
const EXCEPTION_STATE: Record<string, string> = { open: "Open: nobody has looked yet", in_review: "Being reviewed: not corrected yet", resolved: "Resolved", dismissed: "Dismissed" };
const VIEWS: Record<string, { cols: ViewCol[]; keys: string[] }> = {
  visit_exceptions: { keys: ["kind", "clientName", "clientCode", "caregiverName", "serviceName", "scheduledStart", "scheduledEnd", "openedAt"], cols: [
    { h: "Client", render: client }, { h: "Caregiver", render: caregiver }, { h: "Service", render: (r) => <span>{String(r.serviceName ?? "")}</span> },
    { h: "Date", nowrap: true, render: (r) => { const to = recordLink(r); return to ? <Link to={to} data-testid="open-record" className="font-medium text-violet-800 underline">{reportDate(r.scheduledStart ?? r.openedAt)}</Link> : <span>{reportDate(r.scheduledStart ?? r.openedAt)}</span>; } },
    { h: "Scheduled time", nowrap: true, render: (r) => <span>{reportTimeRange(r.scheduledStart, r.scheduledEnd) || <span className="text-slate-500">Not scheduled</span>}</span> },
    { h: "Exception", render: (r) => <span><span className="font-medium">{cap(word(r.kind))}</span><span className="block text-xs text-slate-600">{r.resolutionCode === "not_applicable" ? "Closed: not applicable" : EXCEPTION_STATE[String(r.status)] ?? cap(word(r.status))}</span></span> },
  ] },
  unsigned_checkouts: { keys: ["clientName", "clientCode", "caregiverName", "serviceDate", "checkoutAt", "pendingHours", "reason", "state"], cols: [
    { h: "Client", render: client }, { h: "Caregiver", render: caregiver }, { h: "Service date", nowrap: true, render: (r) => <span>{reportDate(r.serviceDate)}</span> },
    { h: "Checked out", nowrap: true, render: (r) => <span>{reportTime(r.checkoutAt)}</span> },
    { h: "Pending", nowrap: true, render: (r) => <span>{r.pendingHours === null || r.pendingHours === undefined ? "" : `${String(r.pendingHours)} h`}</span> },
    { h: "Reason", render: (r) => <span>{cap(word(r.reason))}</span> },
    { h: "State", render: (r) => <span>{cap(word(r.state))}</span> },
  ] },
  time_signature_register: { keys: ["clientName", "clientCode", "caregiverName", "serviceDate", "scheduledStart", "scheduledEnd", "actualTimeIn", "actualTimeOut", "signatureStatus", "serviceName"], cols: [
    { h: "Client", render: client }, { h: "Caregiver", render: caregiver }, { h: "Service date", nowrap: true, render: (r) => <span>{reportDate(r.serviceDate)}</span> },
    { h: "Scheduled time", nowrap: true, render: (r) => <span>{reportTimeRange(r.scheduledStart, r.scheduledEnd) || <span className="text-slate-500">Not scheduled</span>}</span> },
    { h: "Actual in", nowrap: true, render: (r) => punch(r, "actualTimeIn") }, { h: "Actual out", nowrap: true, render: (r) => punch(r, "actualTimeOut") },
    { h: "Signature status", nowrap: true, render: (r) => chip(sigWords[String(r.signatureStatus)] ?? cap(word(r.signatureStatus)), sigTone(r.signatureStatus)) },
  ] },
  billing_review: { keys: ["clientName", "clientCode", "caregiverName", "serviceDate", "recordedMinutes", "reviewedMinutes", "billableMinutes", "signatureStatus", "openExceptions"], cols: [
    { h: "Client", render: client }, { h: "Caregiver", render: caregiver }, { h: "Service date", nowrap: true, render: (r) => <span>{reportDate(r.serviceDate)}</span> },
    { h: "Recorded (min)", nowrap: true, render: (r) => <span>{String(r.recordedMinutes ?? "")}</span> }, { h: "Reviewed (min)", nowrap: true, render: (r) => <span>{String(r.reviewedMinutes ?? "")}</span> },
    { h: "Billable (min)", nowrap: true, render: (r) => <span>{String(r.billableMinutes ?? "")}</span> },
    { h: "Signature", nowrap: true, render: (r) => chip(sigWords[String(r.signatureStatus)] ?? cap(word(r.signatureStatus)), sigTone(r.signatureStatus)) },
    { h: "Open exceptions", nowrap: true, render: (r) => <span>{String(r.openExceptions ?? "")}</span> },
  ] },
};
const input = "mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-base";
const fail = (cause: unknown) => (cause instanceof Error && cause.message ? cause.message : "Could not save. Check your connection and try again.");

/** The open exceptions, inside the Needs action tab of Visits & EVV (the same table and the same actions as before). Nothing renders where the exception reports are not turned on. */
export function ExceptionsSection() {
  const { hasPermission } = useOrganization();
  const { available } = useHomeLabelsAvailable(hasPermission("visits.read"));
  if (!available) return null;
  return <section aria-label="Open exceptions" className="space-y-2"><div className="flex items-center gap-1.5"><h2 className="text-lg font-semibold">Open exceptions</h2><InfoTip label="About Open exceptions">Visit problems that are still open.</InfoTip></div><p className="text-sm text-slate-600">{REPORTS[0]!.hint}</p><ReportTable def={REPORTS[0]!} key="visit_exceptions" /></section>;
}

export function VerificationReportsPage() {
  const { hasPermission, activeOrganizationId } = useOrganization();
  const { available } = useHomeLabelsAvailable(hasPermission("visits.read") || hasPermission("organization.update"));
  const [search] = useSearchParams();
  const report = search.get("report");
  if (!hasPermission("visits.read")) return <p className="text-sm text-slate-600">You do not have access to this page.</p>;
  if (!available) return <p className="text-sm text-slate-600">Visit verification is not turned on for your agency yet.</p>;
  // An old address for the exceptions list (or none) opens the Needs action tab, where they now live.
  if (!report || report === "visit_exceptions" || !REPORTS.some((r) => r.key === report)) return <Navigate to="/service-verification/reports?view=exceptions" replace />;
  const def = REPORTS.find((r) => r.key === report)!;
  return (
    <div className="w-full space-y-3" data-org={activeOrganizationId ?? undefined}>
      <div className="flex items-center gap-1.5"><h1 className="text-2xl font-semibold">Visits &amp; EVV</h1><InfoTip label="About Visits and EVV">Visit verification reports.</InfoTip></div>
      <VisitsEvvTabs active={tabForReport(report)} verificationOn />
      {tabForReport(report) === null ? <p className="text-xs text-slate-600">Related report: {def.title}. Billing approval stays on the <Link to="/billing-review" className="underline">Billing</Link> screen.</p> : <div className="flex items-center gap-1.5"><h2 className="text-lg font-semibold">{def.title}</h2><InfoTip label={`About ${def.title}`}>{"{def.description}"}</InfoTip></div>}
      <p className="text-sm text-slate-600">{def.hint}</p>
      {report === "label_inventory" ? <LabelInventory /> : <ReportTable def={def} key={def.key} />}
      {report === "unsigned_checkouts" ? <FamilySigningPanel /> : null}
    </div>
  );
}

function ReportTable({ def }: { def: ReportDef }) {
  const api = useAwsApi();
  const cache = useQueryClient();
  const { activeOrganizationId, hasPermission } = useOrganization();
  const [from, setFrom] = useState(""); const [to, setTo] = useState(""); const [status, setStatus] = useState(def.key === "visit_exceptions" ? "open" : "");
  const [includeResolved, setIncludeResolved] = useState(false);
  const [office, setOffice] = useState("");
  const [kind, setKind] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const { offices, available: officesOn } = useOffices();
  const headerOnly = useHeaderOfficeOnly();
  const [note, setNote] = useState<string | null>(null);
  const query = { organizationId: activeOrganizationId, from: from || null, to: to || null, status: status || null, officeId: office || null, ...(def.key === "visit_exceptions" && kind ? { kind } : {}), ...(def.key === "unsigned_checkouts" && includeResolved ? { includeResolved: "true" } : {}) };
  const data = useQuery({ queryKey: ["verification-report", def.key, query], retry: false, enabled: !!activeOrganizationId,
    queryFn: async () => (await api.get<{ rows: Row[] }>(`/v1/verification-reports/${def.key}`, query)).rows });
  const refresh = () => { setSelected(new Set()); void cache.invalidateQueries({ queryKey: ["verification-report", def.key] }); void cache.invalidateQueries({ queryKey: ["aws-attention"] }); };
  const bulk: Bulk | undefined = def.key === "visit_exceptions" && hasPermission("visits.manage") ? { selected, toggle: (id) => setSelected((o) => { const n = new Set(o); if (n.has(id)) n.delete(id); else n.add(id); return n; }) } : undefined;
  async function csv() {
    setNote(null);
    try {
      const file = await api.get<{ csv: string; filename: string }>(`/v1/verification-reports/${def.key}`, { ...query, format: "csv" });
      const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([file.csv], { type: "text/csv" })); a.download = file.filename; a.click(); URL.revokeObjectURL(a.href);
    } catch (cause) { setNote(fail(cause)); }
  }
  const rows = data.data ?? [];
  return (
    <section aria-label={def.title} className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm font-medium">From<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={input} /></label>
        <label className="text-sm font-medium">To<input type="date" value={to} onChange={(e) => setTo(e.target.value)} className={input} /></label>
        {officesOn && !headerOnly ? <label className="text-sm font-medium">Office<select value={office} onChange={(e) => setOffice(e.target.value)} className={input}><option value="">All offices</option>{offices.filter((o) => o.isActive).map((o) => <option key={o.officeId} value={o.officeId}>{o.name}</option>)}</select></label> : null}
        {def.statuses ? <label className="text-sm font-medium">Status<select value={status} onChange={(e) => setStatus(e.target.value)} className={input}><option value="">All</option>{def.statuses.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label> : null}
        {def.key === "visit_exceptions" ? <label className="text-sm font-medium">Kind<select value={kind} onChange={(e) => { setKind(e.target.value); setSelected(new Set()); }} className={input}><option value="">All kinds</option>{["missing_punch", "failed_punch", "overdue_clock_out", "location_issue", "overlap", "disputed_signature", "correction_request"].map((k) => <option key={k} value={k}>{cap(word(k))}</option>)}</select></label> : null}
        {def.key === "unsigned_checkouts" ? <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={includeResolved} onChange={(e) => setIncludeResolved(e.target.checked)} className="h-5 w-5" />Show cleared</label> : null}
        {hasPermission("reports.export") ? <>
          <Button type="button" onClick={() => void csv()}>Download CSV</Button>
          <Button type="button" onClick={() => exportRows("xlsx", def.key.replace(/_/g, "-"), def.title.slice(0, 31), def.columns.map(([h, k]) => [h, k, (v: unknown) => show(k, v)] as const), rows)}>Download Excel</Button>
          <Button type="button" onClick={() => window.print()}>Print</Button></> : null}
      </div>
      {note ? <p role="alert" className="text-sm text-red-700">{note}</p> : null}
      {data.isPending ? <p>Loading…</p> : null}
      {data.isError ? <p role="alert">This report could not be loaded.</p> : null}
      {data.isSuccess && rows.length === 0 ? <p>Nothing to show for these filters.</p> : null}
      {bulk && rows.some(bulkEligible) ? <BulkBar rows={rows} bulk={bulk} setSelected={setSelected} refresh={refresh} /> : null}
      {rows.length > 0 ? <ReportRows def={def} rows={rows} refresh={refresh} bulk={bulk} /> : null}
    </section>
  );
}

/** Close many exceptions at once (0165). Only the kinds that need no separate decision can be selected; one reason is recorded on each; the impact is shown before anything is saved. */
function BulkBar({ rows, bulk, setSelected, refresh }: { rows: Row[]; bulk: Bulk; setSelected: (s: Set<string>) => void; refresh: () => void }) {
  const api = useAwsApi();
  const { activeOrganizationId } = useOrganization();
  const eligible = rows.filter(bulkEligible).map((r) => String(r.exceptionId));
  const n = bulk.selected.size;
  const [outcome, setOutcome] = useState<ExceptionOutcome>("resolved");
  const [reason, setReason] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  async function go() {
    setBusy(true); setMsg(null);
    try {
      const r = await api.post<{ result: { closed: number; skipped: number } }>("/v1/visit-exceptions/bulk-resolve", { organizationId: activeOrganizationId, exceptionIds: [...bulk.selected], action: outcome, note: reason.trim() });
      setMsg({ ok: true, text: `${r.result.closed} closed${r.result.skipped ? `, ${r.result.skipped} skipped (already closed or a kind that needs its own decision)` : ""}.` });
      setConfirming(false); setReason(""); refresh();
    } catch (cause) { setMsg({ ok: false, text: fail(cause) }); setConfirming(false); } finally { setBusy(false); }
  }
  return (
    <div className="space-y-2 rounded-lg border border-slate-300 bg-slate-50 p-3" role="region" aria-label="Close several exceptions" data-testid="bulk-bar">
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" className="h-5 w-5" checked={n > 0 && n === eligible.length} onChange={(e) => setSelected(e.target.checked ? new Set(eligible) : new Set())} />Select all {eligible.length} that can be closed here</label>
        <span className="text-sm text-slate-700" aria-live="polite">{n} selected</span>
      </div>
      {n > 0 ? (
        <div className="space-y-2">
          <Outcome value={outcome} onChange={(v) => { setOutcome(v); setConfirming(false); }} />
          <label className="block text-sm font-medium">Reason (kept on each one)<input value={reason} maxLength={500} onChange={(e) => { setReason(e.target.value); setConfirming(false); }} className={input} /></label>
          <Button type="button" variant="secondary" disabled={reason.trim().length < 3} onClick={() => setConfirming(true)}>Review {n} selected</Button>
          {confirming ? (
            <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950" role="region" aria-label="Impact" data-testid="bulk-impact">
              <p className="font-semibold">This closes {n} exception{n === 1 ? "" : "s"} as “{OUTCOMES.find(([v]) => v === outcome)![1].split(":")[0]}”.</p>
              <HelpLine>It does not cancel any shift, void any visit or change worked time, payroll, EVV or billing. Each keeps its reason and an audit entry, and is not raised again for the same shift or visit.</HelpLine>
              <div className="flex gap-2"><Button type="button" disabled={busy} onClick={() => void go()}>{busy ? "Saving…" : `Close ${n}`}</Button><Button type="button" variant="secondary" onClick={() => setConfirming(false)}>Back</Button></div>
            </div>
          ) : null}
        </div>
      ) : null}
      {msg ? <p role={msg.ok ? "status" : "alert"} className={msg.ok ? "text-sm text-emerald-800" : "text-sm text-red-700"}>{msg.text}</p> : null}
    </div>
  );
}

/** Essential columns first; everything else on the row (punch methods, location evidence, secondary identifiers, audit values) is one tap away under Details. A table on a desktop, cards on a phone. */
function ReportRows({ def, rows, refresh, bulk }: { def: ReportDef; rows: Row[]; refresh: () => void; bulk?: Bulk | undefined }) {
  const desktop = useIsDesktop();
  const [open, setOpen] = useState<Set<string>>(new Set());
  const view = VIEWS[def.key];
  const rowKey = (r: Row, i: number) => String(r.exceptionId ?? r.visitId ?? i);
  const toggle = (k: string) => setOpen((o) => { const n = new Set(o); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  if (!view) {   // corrections and audit: its own full columns, with readable dates
    return <div className="overflow-x-auto"><table className="w-full text-left text-sm" aria-label={def.title}>
      <thead><tr>{def.columns.map(([h]) => <th key={h} className="border-b border-slate-300 px-2 py-2 font-semibold">{h}</th>)}<th className="border-b border-slate-300 px-2 py-2 font-semibold">Actions</th></tr></thead>
      <tbody>{rows.map((r, i) => <tr key={rowKey(r, i)} className="align-top odd:bg-slate-50">
        {def.columns.map(([h, k]) => <td key={h} className={`px-2 py-2 ${/At|When|Start|End/.test(k) ? "whitespace-nowrap" : ""}`}>{show(k, r[k])}</td>)}
        <td className="px-2 py-2"><RowActions report={def.key} row={r} onChanged={refresh} /></td>
      </tr>)}</tbody>
    </table></div>;
  }
  const extra = def.columns.filter(([, k]) => !view.keys.includes(k) && !(k === "clientName"));
  const details = (r: Row) => <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2 lg:grid-cols-3" data-testid="row-details">
    {extra.map(([h, k]) => { const t = cap(show(k, r[k])); return <div key={k} className="flex gap-2"><dt className="shrink-0 text-slate-600">{h}:</dt><dd className="min-w-0 break-words text-slate-900">{t || "—"}</dd></div>; })}
  </dl>;
  const toggleBtn = (k: string) => <button type="button" aria-expanded={open.has(k)} onClick={() => toggle(k)} className="inline-flex min-h-11 items-center rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold md:min-h-8">{open.has(k) ? "Hide details" : "Details"}</button>;
  if (!desktop) {
    return <ul className="space-y-2" aria-label={def.title}>{rows.map((r, i) => { const k = rowKey(r, i); return (
      <li key={k} className="rounded-xl border border-slate-200 bg-white p-3" data-testid="report-card">
        {bulk && bulkEligible(r) ? <label className="mb-1 flex items-center gap-2 text-sm"><input type="checkbox" className="h-5 w-5" checked={bulk.selected.has(String(r.exceptionId))} onChange={() => bulk.toggle(String(r.exceptionId))} />Select</label> : null}
        <p className="text-base">{view.cols[0]!.render(r)}</p>
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">{view.cols.slice(1).map((c) => <div key={c.h} className="contents"><dt className="text-slate-600">{c.h}</dt><dd className="min-w-0 text-slate-900">{c.render(r)}</dd></div>)}</dl>
        <div className="mt-2 flex flex-wrap items-start gap-2">{toggleBtn(k)}<RowActions report={def.key} row={r} onChanged={refresh} /></div>
        {open.has(k) ? <div className="mt-2 border-t border-slate-200 pt-2">{details(r)}</div> : null}
      </li>); })}</ul>;
  }
  return <div className="w-full"><table className="w-full text-left text-sm" aria-label={def.title}>
    <thead><tr>{bulk ? <th scope="col" className="w-8 border-b border-slate-300 px-3 py-2"><span className="sr-only">Select</span></th> : null}{view.cols.map((c) => <th key={c.h} scope="col" className="whitespace-nowrap border-b border-slate-300 px-3 py-2 font-semibold">{c.h}</th>)}<th scope="col" className="border-b border-slate-300 px-3 py-2 font-semibold">Action</th></tr></thead>
    <tbody>{rows.map((r, i) => { const k = rowKey(r, i); return (<Fragment key={k}>
      <tr className="align-top odd:bg-slate-50" data-testid="report-row">
        {bulk ? <td className="px-3 py-2">{bulkEligible(r) ? <input type="checkbox" className="h-5 w-5" aria-label="Select this exception" checked={bulk.selected.has(String(r.exceptionId))} onChange={() => bulk.toggle(String(r.exceptionId))} /> : null}</td> : null}
        {view.cols.map((c) => <td key={c.h} className={`px-3 py-2 ${c.nowrap ? "whitespace-nowrap" : ""}`}>{c.render(r)}</td>)}
        <td className="px-3 py-2"><div className="flex flex-wrap items-start gap-2 [&_button]:whitespace-nowrap">{toggleBtn(k)}<RowActions report={def.key} row={r} onChanged={refresh} /></div></td>
      </tr>
      {open.has(k) ? <tr className="bg-slate-50"><td colSpan={view.cols.length + 1 + (bulk ? 1 : 0)} className="border-b border-slate-200 px-3 pb-3">{details(r)}</td></tr> : null}
    </Fragment>); })}</tbody>
  </table></div>;
}

type ExceptionOutcome = "resolved" | "dismissed" | "not_applicable";
const OUTCOMES: Array<[ExceptionOutcome, string]> = [["resolved", "Resolved: it was dealt with"], ["dismissed", "Dismissed: no action needed"], ["not_applicable", "Not applicable: it should never have been raised"]];
function Outcome({ value, onChange }: { value: ExceptionOutcome; onChange: (v: ExceptionOutcome) => void }) {
  return <label className="block">Outcome<select value={value} onChange={(e) => onChange(e.target.value as ExceptionOutcome)} className={input}>{OUTCOMES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>;
}
/** The kinds that can be closed in bulk: no separate decision workflow behind them (a correction request and a disputed signature each have their own). */
const BULK_KINDS = new Set(["missing_punch", "failed_punch", "overdue_clock_out", "location_issue"]);
const bulkEligible = (r: Row) => BULK_KINDS.has(String(r.kind)) && (r.status === "open" || r.status === "in_review");
interface Bulk { selected: Set<string>; toggle: (id: string) => void }

function RowActions({ report, row, onChanged }: { report: string; row: Row; onChanged: () => void }) {
  const api = useAwsApi();
  const { activeOrganizationId, hasPermission } = useOrganization();
  const manage = hasPermission("visits.manage");
  const [open, setOpen] = useState<null | "resolve" | "link">(null);
  const [text, setText] = useState(""); const [name, setName] = useState(""); const [role, setRole] = useState("client"); const [check, setCheck] = useState(""); const [reason, setReason] = useState("poor_connectivity");
  const [outcome, setOutcome] = useState<ExceptionOutcome>("resolved");
  const [link, setLink] = useState<string | null>(null);
  const [mail, setMail] = useState(""); const [emailed, setEmailed] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const org = activeOrganizationId;
  const run = useMutation({ mutationFn: async (task: () => Promise<void>) => task(), onSuccess: () => { onChanged(); }, onError: (c) => setNote(fail(c)) });
  if (!manage) return null;

  if (report === "visit_exceptions" && row.kind !== "overdue_clock_out" && row.kind !== "location_issue" && row.kind !== "correction_request" && (row.status === "open" || row.status === "in_review")) {
    return <div className="space-y-1">
      <div className="flex gap-1">
        {row.status === "open" ? <Button type="button" onClick={() => run.mutate(async () => { await api.post(`/v1/visit-exceptions/${row.exceptionId}/resolve`, { organizationId: org, action: "reviewing", note: "Review started" }); })}>Start review</Button> : null}
        <Button type="button" onClick={() => setOpen(open ? null : "resolve")}>Resolve</Button>
      </div>
      <HelpLine>Start review only marks that someone is looking. It does not correct anything. Resolve closes it and records what was done.</HelpLine>
      {open === "resolve" ? <div className="space-y-1"><label className="block">Resolve: what was done to correct or close it?<input value={text} onChange={(e) => setText(e.target.value)} className={input} /></label>
        <Outcome value={outcome} onChange={setOutcome} />
        <Button type="button" disabled={text.trim().length < 3 || run.isPending} onClick={() => run.mutate(async () => { await api.post(`/v1/visit-exceptions/${row.exceptionId}/resolve`, { organizationId: org, action: outcome, note: text.trim() }); setOpen(null); setText(""); })}>Save decision</Button></div> : null}
      {note ? <p role="alert" className="text-red-700">{note}</p> : null}
    </div>;
  }
  // Audited missed-punch correction: a request, then a DIFFERENT reviewer decides. Approving a signed visit with a material time change reopens "Signature pending".
  if (report === "visit_exceptions" && row.kind === "correction_request" && (row.status === "open" || row.status === "in_review")) {
    const requestId = (row.detail as { request_id?: string } | null)?.request_id;
    if (!requestId) return null;
    const decide = (approve: boolean) => run.mutate(async () => { await api.post(`/v1/punch-corrections/${requestId}/decide`, { organizationId: org, approve, note: text.trim(), locationDecision: approve ? "accepted" : "rejected" }, { idempotencyKey: newIdempotencyKey() }); setText(""); });
    return <div className="space-y-1">
      <label className="block">Decision note<input value={text} onChange={(e) => setText(e.target.value)} className={input} /></label>
      <div className="flex gap-1"><Button type="button" disabled={run.isPending || text.trim().length < 3} onClick={() => decide(true)}>Approve</Button><Button type="button" disabled={run.isPending || text.trim().length < 3} onClick={() => decide(false)}>Reject</Button></div>
      <p className="text-xs text-slate-600">Someone other than the person who asked must decide.</p>
      {note ? <p role="alert" className="text-red-700">{note}</p> : null}
    </div>;
  }
  if (report === "visit_exceptions" && (row.kind === "overdue_clock_out" || row.kind === "location_issue") && (row.status === "open" || row.status === "in_review")) {
    const visit = String(row.visitId ?? "");
    return <div className="space-y-1">
      <div className="flex flex-wrap gap-1">
        <Button type="button" onClick={() => setOpen(open ? null : "resolve")}>Resolve</Button>
        {row.kind === "overdue_clock_out" && visit ? <Button type="button" onClick={() => setOpen(open === "link" ? null : "link")}>Request time correction</Button> : null}
      </div>
      <HelpLine>Resolving closes this flag only. It does not close the visit, cancel a shift or change worked time, payroll or billing.</HelpLine>
      {open === "resolve" ? <div className="space-y-1"><label className="block">What was decided?<input value={text} onChange={(e) => setText(e.target.value)} className={input} /></label>
        <Outcome value={outcome} onChange={setOutcome} />
        <Button type="button" disabled={text.trim().length < 3 || run.isPending} onClick={() => run.mutate(async () => { await api.post(`/v1/visit-exceptions/${row.exceptionId}/resolve`, { organizationId: org, action: outcome, note: text.trim() }); setOpen(null); setText(""); })}>Save decision</Button></div> : null}
      {open === "link" ? <div className="space-y-1">
        <label className="block">Actual clock-out time<input type="datetime-local" value={name} onChange={(e) => setName(e.target.value)} className={input} /></label>
        <label className="block">Why was it missed?<select value={reason} onChange={(e) => setReason(e.target.value)} className={input}><option value="poor_connectivity">Poor connectivity</option><option value="dead_phone">Dead phone</option><option value="lost_tag">Lost or missing tag</option><option value="delayed_login">Delayed login</option><option value="other">Other</option></select></label>
        <label className="block">Details<input value={check} onChange={(e) => setCheck(e.target.value)} className={input} /></label>
        <Button type="button" disabled={run.isPending || !name || check.trim().length < 3} onClick={() => run.mutate(async () => {
          await api.post(`/v1/visits/${visit}/punch-corrections`, { reasonCode: reason, reasonNote: check.trim(), requestedTimeOut: new Date(name).toISOString() }, { idempotencyKey: newIdempotencyKey() }); setOpen(null);
        })}>Send request</Button></div> : null}
      {note ? <p role="alert" className="text-red-700">{note}</p> : null}
    </div>;
  }
  if (report === "unsigned_checkouts" && row.state === "pending") {
    const visit = String(row.visitId);
    return <div className="space-y-1">
      <div className="flex flex-wrap gap-1">
        <Button type="button" onClick={() => run.mutate(async () => { await api.post(`/v1/visits/${visit}/signature-followup/owner`, { organizationId: org, assignToMe: true }); })}>Take ownership</Button>
        <Button type="button" onClick={() => setOpen(open ? null : "link")}>{row.lastRequestAt ? "Send again" : "Send signing link"}</Button>
      </div>
      {open === "link" ? <div className="space-y-1">
        <HelpLine>Use the person on file. A new link replaces the earlier one, expires in 7 days and works once. Give the code to them by phone.</HelpLine>
        <label className="block">Name<input value={name} onChange={(e) => setName(e.target.value)} className={input} /></label>
        <label className="block">Who<select value={role} onChange={(e) => setRole(e.target.value)} className={input}><option value="client">Client</option><option value="parent">Parent</option><option value="guardian">Guardian</option><option value="authorized_representative">Authorized representative</option></select></label>
        <label className="block">How you checked who they are<input value={check} onChange={(e) => setCheck(e.target.value)} className={input} /></label>
        <label className="block">Email address (optional: email the link)<input type="email" value={mail} onChange={(e) => setMail(e.target.value)} className={input} autoComplete="off" /></label>
        {mail.trim() ? <Button type="button" disabled={run.isPending || name.trim().length < 2 || check.trim().length < 5 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mail.trim())} onClick={() => run.mutate(async () => {
          setNote(null); setEmailed(null);
          const made = await api.post<{ requestId: string; emailSent: boolean; code?: string; token?: string; error?: string }>(`/v1/visits/${visit}/signature-link-email`, { organizationId: org, recipientName: name.trim(), recipientRole: role, recipientEmail: mail.trim(), identityCheck: check.trim(), expiresInDays: 7 }, { idempotencyKey: newIdempotencyKey() });
          if (made.emailSent) { setEmailed(`Email sent. Give them this 6-digit code by phone: ${made.code}. The code is not in the email.`); setMail(""); }
          else { setNote("The email could not be sent. The link is shown below: copy it instead."); if (made.token) setLink(`${window.location.origin}/confirm-visit#${made.token}   code ${made.code}`); }
        })}>Email the link</Button> : null}
        {emailed ? <p role="status" className="rounded bg-emerald-50 p-2" data-testid="emailed-note">{emailed}</p> : null}
        <Button type="button" disabled={run.isPending || name.trim().length < 2 || check.trim().length < 5} onClick={() => run.mutate(async () => {
          const made = await api.post<{ requestId: string; token: string | null; code: string | null }>(`/v1/visits/${visit}/confirmation-requests`, { channel: "link", recipientName: name.trim(), recipientRole: role, identityCheck: check.trim(), expiresInDays: 7 }, { idempotencyKey: newIdempotencyKey() });
          await api.post(`/v1/visits/${visit}/signature-followup/delivery`, { organizationId: org, action: "request_created", requestId: made.requestId, channel: "copied", status: "created" });
          if (made.token) setLink(`${window.location.origin}/confirm-visit#${made.token}   code ${made.code}`);
        })}>Create link</Button>
        {link ? <div className="rounded bg-slate-100 p-2"><p className="break-all" data-testid="signing-link">{link}</p>
          <Button type="button" onClick={() => run.mutate(async () => { await navigator.clipboard?.writeText(link.split("   ")[0]!); await api.post(`/v1/visits/${visit}/signature-followup/delivery`, { organizationId: org, action: "link_copied", channel: "copied", status: "copied" }); setLink(null); setOpen(null); })}>Copy link</Button></div> : null}
      </div> : null}
      {note ? <p role="alert" className="text-red-700">{note}</p> : null}
    </div>;
  }
  return null;
}

/** Operations > Home stickers: register, print or program, and see every sticker. The same inventory as the last tab of Visit verification, with its own menu entry. */
export function HomeStickersPage() {
  const { hasPermission } = useOrganization();
  const { available } = useHomeLabelsAvailable(hasPermission("visits.read") || hasPermission("organization.update") || hasPermission("clients.manage"));
  if (!hasPermission("clients.manage") && !hasPermission("visits.read")) return <p className="text-sm text-slate-600">You do not have access to this page.</p>;
  if (!available) return <p className="text-sm text-slate-600">Home stickers are not turned on for your agency yet.</p>;
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-1.5"><h1 className="text-2xl font-semibold">Home stickers</h1><InfoTip label="About Home stickers">Home stickers: register, print and check status.</InfoTip></div>
      <LabelInventory />
    </div>
  );
}
