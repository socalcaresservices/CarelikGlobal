import { useQuery, useQueryClient } from "@tanstack/react-query";
import { confirmLeave, saveFailed, useUnsavedChanges } from "./unsaved-changes";
import { LeaveGuard, UnsavedNote } from "./unsaved-changes-ui";
import { RecordOffice } from "./record-office";
import { nameWithCode } from "./name-label";
import { SortTh } from "./ui/sort-th";
import { useSortedRows } from "./ui/table-sort";
import { useState } from "react";
import { Link } from "react-router-dom";
import { RoundingSection } from "./billing-rounding";
import { APPROVAL_STATUS_CLASS, APPROVAL_STATUS_LABEL, APPROVAL_STATUS_NOTE, approvableMinutes, billingStateOf, formatClock, formatDuration, formatUsDate, visitScheduleLabel, type ApprovalStatus } from "./billing-format";
import { activeFilterCount, applyBillingFilters, filterOptions, NO_FILTERS, type BillingFilters } from "./billing-filters";
import { Button, Card } from "@carelik/ui";
import { InfoTip } from "./ui/info-tip";
import { clockText, minutesBetween, reasonRequired, timeInputValue, zonedToIso } from "./billing-adjust";
import { CompactAlert } from "./ui/compact-alert";
import { confirmationMethodLabel, formatHours } from "@/lib/service-verification";
import { useIsNarrow } from "@/lib/use-is-narrow";
import { ExportMenu } from "./export-menu";
import type { ExportColumn } from "./report-export";
import { newIdempotencyKey, type BillingApprovalRow, type BillingReviewRow } from "@/lib/sv-backend";
import { useServiceVerificationBackend } from "@/lib/sv-backend-supabase";
import { useOrganization } from "@/providers/organization-provider";
import { useClientOffices, useOffices } from "./offices-data";
import { HelpLine } from "./ui/help-line";

function monthBounds(now = new Date()) {
  const y = now.getFullYear();
  const m = now.getMonth();
  const pad = (n: number) => String(n).padStart(2, "0");
  const last = new Date(y, m + 1, 0).getDate();
  return { from: `${y}-${pad(m + 1)}-01`, to: `${y}-${pad(m + 1)}-${pad(last)}` };
}


const money = (cents: number) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });

/** One open form at a time. The idempotency key is fixed when the form opens, so a retry cannot approve twice. */
type Pending =
  | { kind: "approve"; row: BillingReviewRow; minutes: string; start: string; end: string; basis: "manual" | "scheduled_duration"; reason: string; saved: boolean; base: string; key: string; busy: boolean; error: string | null }
  | { kind: "void"; approval: BillingApprovalRow; reason: string; key: string; busy: boolean; error: string | null };

/** The billing-time entries, to tell whether anything changed since the form opened or was last saved. */
const entries = (p: { minutes: string; start: string; end: string; basis: string; reason: string }) => JSON.stringify([p.minutes, p.start, p.end, p.basis, p.reason]);
const DRAWER = "billing-drawer";
const opened = (p: Omit<Extract<Pending, { kind: "approve" }>, "base">): Pending => ({ ...p, base: entries(p) });

/**
 * Billing review and human billing approval. Ready for Review means the automatic
 * checks passed; a person with billing.approve then approves the billable
 * minutes. Approval is not payer submission. Dollar amounts appear only for
 * holders of billing.read (owner); the server returns null to everyone else.
 */
export function BillingReviewPage() {
  const backend = useServiceVerificationBackend();
  const { activeOrganizationId, activeOrganization, hasPermission } = useOrganization();
  const tz = (activeOrganization as { timezone?: string } | null)?.timezone || "America/Los_Angeles";
  const [{ from, to }, setRange] = useState(monthBounds);
  const [signature, setSignature] = useState<{ visitId: string; url: string | null; error: string | null } | null>(null);
  const canRead = hasPermission("billing.visits.read");
  const canApprove = hasPermission("billing.approve") && !!backend.approveVisitForBilling;
  const canSeeMoney = hasPermission("billing.read");
  const queryClient = useQueryClient();
  const [pending, setPending] = useState<Pending | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const dirty = pending?.kind === "approve" ? entries(pending) !== pending.base : !!pending?.reason;
  useUnsavedChanges(dirty, DRAWER);
  const narrow = useIsNarrow();
  const [filters, setFilters] = useState<BillingFilters>(NO_FILTERS);

  const query = useQuery({
    queryKey: ["aws-billing-review", activeOrganizationId, from, to],
    queryFn: () => backend.listBillingReview!(activeOrganizationId!, from, to),
    enabled: !!activeOrganizationId && canRead && !!backend.listBillingReview,
  });
  const approvalsQuery = useQuery({
    queryKey: ["aws-billing-approvals", activeOrganizationId, from, to],
    queryFn: () => backend.listBillingApprovals!(activeOrganizationId!, from, to),
    enabled: !!activeOrganizationId && canRead && !!backend.listBillingApprovals,
  });
  const activeApproval = new Map<string, BillingApprovalRow>();
  for (const a of approvalsQuery.data ?? []) if (!a.voidedAt) activeApproval.set(a.visitId, a);

  async function submitPending(saveOnly = false) {
    if (!pending || pending.busy) return;
    if (pending.kind === "approve") {
      const row = pending.row;
      const eligible = approvableMinutes(row);
      const windowMinutes = pending.start && pending.end ? minutesBetween(row.serviceDate, pending.start, pending.end, tz) : null;
      const minutes = windowMinutes ?? Number(pending.minutes);
      const ceiling = Math.max(row.workedMinutes ?? 0, row.scheduledMinutes ?? 0);
      if (!Number.isInteger(minutes) || minutes < 1 || minutes > ceiling) {
        setPending({ ...pending, error: `Enter whole minutes from 1 to ${ceiling} (the longer of the worked time and the scheduled duration).` });
        return;
      }
      const reason = pending.reason.trim();
      if ((saveOnly || reasonRequired(minutes, eligible, !!row.shortVisit, !!row.exceedsScheduled)) && reason.length < 3) {
        setPending({ ...pending, error: saveOnly ? "Give the reason for this billing time." : row.shortVisit ? "This is a short visit. Give the reason it is billable, or cancel and review it." : "Give the reason for this billing time." });
        return;
      }
      setPending({ ...pending, busy: true, error: null });
      try {
        const plain = !saveOnly && pending.basis === "manual" && windowMinutes === null && !reasonRequired(minutes, eligible, !!row.shortVisit, !!row.exceedsScheduled);
        if (plain || !backend.reviewVisitBilling) {
          await backend.approveVisitForBilling!({ visitId: row.visitId, approvedMinutes: minutes, notes: reason || null, idempotencyKey: pending.key });
        } else {
          await backend.reviewVisitBilling({
            visitId: row.visitId, basis: pending.basis, proposedMinutes: windowMinutes === null && pending.basis === "manual" ? minutes : null,
            proposedStart: windowMinutes !== null ? zonedToIso(row.serviceDate, pending.start, tz) : null,
            proposedEnd: windowMinutes !== null ? new Date(new Date(zonedToIso(row.serviceDate, pending.start, tz)).getTime() + windowMinutes * 60000).toISOString() : null,
            reason: reason || null, saveOnly, idempotencyKey: saveOnly ? newIdempotencyKey() : pending.key,
          });
        }
        if (saveOnly) {
          setPending({ ...pending, busy: false, saved: true, base: entries(pending), error: null });
          await queryClient.invalidateQueries({ queryKey: ["aws-billing-review"] });
          return;
        }
        setNotice(`Visit ${row.visitNumber ?? ""} is Approved for Billing (${formatHours(minutes)} h). It has not been submitted or paid.`);
        setPending(null);
      } catch (cause) {
        setPending({ ...pending, busy: false, error: saveOnly ? saveFailed(cause) : cause instanceof Error ? cause.message : "Approval failed. Nothing was approved; try again." });
        return;
      }
    } else {
      if (!pending.reason.trim()) {
        setPending({ ...pending, error: "A reason is required." });
        return;
      }
      setPending({ ...pending, busy: true, error: null });
      try {
        await backend.voidBillingApproval!({ billingApprovalId: pending.approval.billingApprovalId, reason: pending.reason.trim(), idempotencyKey: pending.key });
        setNotice(`Approval for visit ${pending.approval.visitNumber ?? ""} voided. The visit shows as Voided and can be approved again.`);
        setPending(null);
      } catch (cause) {
        setPending({ ...pending, busy: false, error: cause instanceof Error ? cause.message : "Void failed. The approval still stands; try again." });
        return;
      }
    }
    await queryClient.invalidateQueries({ queryKey: ["aws-billing-approvals"] });
    await queryClient.invalidateQueries({ queryKey: ["aws-billing-review"] });
  }

  async function showSignature(visitId: string) {
    setSignature({ visitId, url: null, error: null });
    try {
      setSignature({ visitId, url: await backend.getSignatureDataUrl!(visitId), error: null });
    } catch (cause) {
      setSignature({ visitId, url: null, error: cause instanceof Error ? cause.message : "Could not load the signature." });
    }
  }

  function evidenceCell(r: BillingReviewRow) {
    return <>{r.hasSignatureEvidence ? (
                      <Button type="button" variant="secondary" className="min-h-[28px] whitespace-nowrap px-2 py-0.5 text-xs [@media(pointer:coarse)]:min-h-[44px]" onClick={() => void showSignature(r.visitId)}>View signature</Button>
                    ) : (
                      confirmationMethodLabel(r.confirmationMethod)
                    )}</>;
  }
  function approvalCell(r: BillingReviewRow) {
    return <>{(() => {
                      const a = activeApproval.get(r.visitId);
                      if (a) {
                        return (
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            <p className="font-medium text-emerald-800">Approved {formatHours(a.approvedMinutes + (r.adjustmentMinutes ?? 0))} h <span className="text-xs font-normal text-slate-500">by {a.approvedByName}</span></p>
                            {r.adjustmentMinutes ? <span className="text-xs text-slate-700" title={r.adjustmentReason ?? undefined}>includes +{r.adjustmentMinutes} min adjustment</span> : null}
                            {r.approvalInvalid ? <span role="alert" className="text-xs font-medium text-red-700" data-testid="approval-invalid">Approval no longer valid: the visit now has fewer billable minutes. Void it and review the visit.</span> : null}
                            {canApprove ? (
                              <button type="button" className="text-xs text-slate-600 underline" onClick={() => { setNotice(null); setPending({ kind: "void", approval: a, reason: "", key: newIdempotencyKey(), busy: false, error: null }); }}>
                                Void approval
                              </button>
                            ) : null}
                          </div>
                        );
                      }
                      const state = approvalStatus(r);
                      if (state === "reviewed_not_billable") {
                        return <span className="text-slate-600">Reviewed — not billable</span>;
                      }
                      if (state !== "ready_for_review" && state !== "voided") {
                        return (
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                            {(r.reviewReasons ?? []).includes("authorization_decreased") ? (
                              <CompactAlert testId="authorization-decreased" summary="Authorization lowered after confirmation">The authorization was lowered after this visit was confirmed. The visit and its minutes are unchanged; confirm it is still billable, or correct it.</CompactAlert>
                            ) : null}
                            <Link to={`/visits/${r.visitId}`} className="inline-flex min-h-[28px] items-center whitespace-nowrap rounded-md border border-amber-600 px-2 text-xs font-medium [@media(pointer:coarse)]:min-h-[44px] text-amber-900 hover:bg-amber-50">
                              {state === "needs_correction" ? "Correct or resolve" : "Review"}
                            </Link>
                          </div>
                        );
                      }
                      if (!canApprove) return <span className="text-slate-500">Not approved</span>;
                      return (
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          {state === "voided" ? (
                            <p data-testid="void-history" className="text-xs text-rose-800">
                              Approval voided{r.lastVoidAt ? ` ${formatUsDate(r.lastVoidAt)}` : ""}{r.lastVoidedByName ? ` by ${r.lastVoidedByName}` : ""}{r.lastVoidReason ? `: ${r.lastVoidReason}` : ""}
                            </p>
                          ) : null}
                        {r.shortVisit ? <span className="rounded-full bg-amber-100 px-2 text-xs font-medium text-amber-900 ring-1 ring-amber-600" data-testid="short-visit-chip">Short visit: review</span> : null}
                        {r.exceedsScheduled ? <span className="rounded-full bg-amber-100 px-2 text-xs font-medium text-amber-900 ring-1 ring-amber-600">Longer than scheduled</span> : null}
                        {r.proposalMinutes ? <span className="text-xs text-slate-700">Saved: {r.proposalMinutes} min</span> : null}
                        <Button type="button" className="min-h-[28px] whitespace-nowrap px-3 py-0.5 text-xs [@media(pointer:coarse)]:min-h-[44px]" onClick={() => { setNotice(null); setPending(opened({ kind: "approve", row: r, minutes: String(r.proposalMinutes ?? approvableMinutes(r)), start: r.proposalTimeIn ? timeInputValue(r.proposalTimeIn, tz) : "", end: r.proposalTimeOut ? timeInputValue(r.proposalTimeOut, tz) : "", basis: r.proposalBasis ?? "manual", reason: r.proposalReason ?? "", saved: false, key: newIdempotencyKey(), busy: false, error: null })); }}>
                          Approve
                        </Button>
                        </div>
                      );
                    })()}</>;
  }
  function amountCell(r: BillingReviewRow) {
    return <>{(() => {
                        const a = activeApproval.get(r.visitId);
                        if (!a) return "—";
                        return a.amountCents === null ? <span className="text-slate-500">Rate not set</span> : money(a.amountCents);
                      })()}</>;
  }

  function approvalStatus(r: BillingReviewRow): ApprovalStatus {
    return billingStateOf(r, !!activeApproval.get(r.visitId));
  }
  /** One word with a symbol-free chip. In the table (compact) the note is not a second line: it stays in the page for screen readers and as a hover title. */
  function statusPill(r: BillingReviewRow, compact = false) {
    const st = approvalStatus(r);
    const note = APPROVAL_STATUS_NOTE[st] && st !== "ready_for_review" && st !== "approved_for_billing" ? APPROVAL_STATUS_NOTE[st] : null;
    return (
      <span className={compact ? "inline-flex items-center gap-1 whitespace-nowrap" : "inline-flex flex-col items-start gap-0.5"} title={compact && note ? note : undefined}>
        <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${APPROVAL_STATUS_CLASS[st]}`}>{APPROVAL_STATUS_LABEL[st]}</span>
        {note ? <span className={compact ? "sr-only" : "text-[11px] text-slate-600"}>{note}</span> : null}
      </span>
    );
  }
  function clientCell(r: BillingReviewRow) {
    const code = r.clientCode ?? null;
    return (
      <div>
        <p className="max-w-[14rem] break-words font-semibold text-slate-950" title={r.clientName ?? undefined}>{r.clientName ? nameWithCode(r.clientName, code, r.clientNameDuplicate) : code ?? "Client"}</p>
      </div>
    );
  }
  const serviceText = (r: BillingReviewRow) => (r.serviceName ? `${r.serviceName} (${r.serviceCode})` : r.serviceCode);
  const timesText = (r: BillingReviewRow) => (r.timeIn ? `${formatClock(r.timeIn, tz)} – ${formatClock(r.timeOut, tz)}` : "");
  const whenText = (r: BillingReviewRow) => `${formatUsDate(r.serviceDate)}${r.timeIn ? `, ${timesText(r)}` : ""}`;
  const minutesText = (r: BillingReviewRow) =>
    approvableMinutes(r) === r.workedMinutes ? `${formatDuration(r.workedMinutes)} worked and billable-eligible` : `${formatDuration(r.workedMinutes)} worked, ${formatDuration(approvableMinutes(r))} billable-eligible`;
  function detailsCell(r: BillingReviewRow, compact = false) {
    return (
      <details className={compact ? "text-xs text-slate-600 open:basis-full" : "text-xs text-slate-600"}>
        <summary className="inline-flex min-h-5 cursor-pointer items-center whitespace-nowrap select-none text-slate-700 underline [@media(pointer:coarse)]:min-h-[44px]">Visit details</summary>
        <div className="mt-1 whitespace-normal">
          <p className="font-mono break-all">Visit {r.visitNumber ?? "—"}{r.isCorrection ? " (corrected)" : ""}</p>
          <p>{visitScheduleLabel(r.caregiverSchedulingMode, r.scheduledShiftId)}</p>
          {r.authorizationVersion ? <p>Authorization version {r.authorizationVersion}</p> : null}
        </div>
      </details>
    );
  }

  const loaded = query.data ?? [];
  const { offices, available: officesOn } = useOffices(canRead);
  const { byClientCode: officeByCode, ready: officeMapReady } = useClientOffices(officesOn);
  const officeOf = officesOn && officeMapReady ? (r: BillingReviewRow) => officeByCode.get(r.clientCode ?? "")?.slice(0, 1) : undefined;   // the primary office, so no visit is totalled under two offices
  const { rows, sort } = useSortedRows(applyBillingFilters(loaded, filters, approvalStatus, officeOf), {
    client: { get: (r) => r.clientName ?? r.clientCode },
    caregiver: { get: (r) => r.caregiverName },
    when: { get: (r) => r.timeIn ?? r.serviceDate, kind: "date" },
    worked: { get: (r) => r.workedMinutes, kind: "number" },
    evidence: { get: (r) => (r.hasSignatureEvidence ? "Signed" : "No signature") },
    approval: { get: (r) => APPROVAL_STATUS_LABEL[approvalStatus(r)] },
    amount: { get: (r) => activeApproval.get(r.visitId)?.amountCents ?? null, kind: "number" },
  });

  if (!canRead) return <p className="text-sm text-slate-600">You do not have access to billing review.</p>;

  const options = filterOptions(loaded, approvalStatus);
  // What is exported is what is on screen: the same filtered, sorted rows. Money appears only for a role that may see it (billing.read), exactly as on screen.
  const activeApprovalOf = (id: string) => activeApproval.get(id);
  const exportRowsData = rows.map((r) => ({ client: r.clientName ?? r.clientCode ?? "", caregiver: r.caregiverName ?? "", service: serviceText(r), date: r.serviceDate, status: APPROVAL_STATUS_LABEL[approvalStatus(r)], workedMinutes: r.workedMinutes ?? 0, eligibleMinutes: approvableMinutes(r), approvedMinutes: activeApprovalOf(r.visitId)?.approvedMinutes ?? "", amount: activeApprovalOf(r.visitId)?.amountCents != null ? (activeApprovalOf(r.visitId)!.amountCents! / 100).toFixed(2) : "", visit: r.visitNumber ?? "" }));
  const exportColumns: readonly ExportColumn[] = [["Client", "client"], ["Caregiver", "caregiver"], ["Service", "service"], ["Date", "date"], ["Status", "status"], ["Worked (min)", "workedMinutes"], ["Billable-eligible (min)", "eligibleMinutes"], ["Approved (min)", "approvedMinutes"], ...(canSeeMoney ? [["Amount (USD)", "amount"] as const] : []), ["Visit", "visit"]];
  const nFilters = activeFilterCount(filters);
  const setFilter = (key: keyof BillingFilters) => (e: React.ChangeEvent<HTMLSelectElement>) => setFilters((f) => ({ ...f, [key]: e.target.value }));
  const selects: Array<{ key: keyof BillingFilters; label: string; all: string; opts: Array<[string, string]> }> = [
    { key: "client", label: "Client", all: "All clients", opts: options.clients },
    { key: "caregiver", label: "Caregiver", all: "All caregivers", opts: options.caregivers },
    { key: "service", label: "Service", all: "All services", opts: options.services },
    { key: "visitStatus", label: "Visit status", all: "All visit statuses", opts: options.visitStatuses },
    { key: "approval", label: "Approval status", all: "All approval statuses", opts: options.approvals },
    ...(options.reasons.length > 0 ? [{ key: "reason" as const, label: "Review reason", all: "All review reasons", opts: options.reasons }] : []),
    ...(officesOn && officeMapReady && offices.length > 0 ? [{ key: "office" as const, label: "Office", all: "All Offices", opts: [...offices.map((o): [string, string] => [o.officeId, o.isActive ? o.name : `${o.name} (retired)`]), ["none", "Unassigned"] as [string, string]] }] : []),
  ];
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
       <div className="flex items-center gap-1.5">
        <h1 className="text-xl font-bold text-slate-950">Billing review</h1>
        <InfoTip label="About billing review">Approve each Ready for Review visit; approval is not submission or payment. Ready for Review means the visit passed the automatic checks. Approved for Billing is a separate human step. Nothing is sent to a payer from this screen.</InfoTip>
       </div>
        <label className="flex items-center gap-1.5 text-xs font-medium text-slate-600">From
          <input type="date" value={from} onChange={(e) => setRange((r) => ({ ...r, from: e.target.value }))} className="block min-h-[44px] md:min-h-[32px] rounded-md border border-slate-200 px-2 py-1 text-sm [@media(pointer:coarse)]:min-h-[44px]" />
        </label>
        <label className="flex items-center gap-1.5 text-xs font-medium text-slate-600">To
          <input type="date" value={to} onChange={(e) => setRange((r) => ({ ...r, to: e.target.value }))} className="block min-h-[44px] md:min-h-[32px] rounded-md border border-slate-200 px-2 py-1 text-sm [@media(pointer:coarse)]:min-h-[44px]" />
        </label>
      </div>
      {loaded.length > 0 ? (
        // Filter records = which visits are listed. (Visit records also has Show/hide columns, which only changes what is displayed.)
        <details open={nFilters > 0} className="rounded-lg border border-slate-200 bg-og-card px-3 py-1.5">
          <summary className="flex min-h-[28px] cursor-pointer select-none items-center text-sm font-medium text-slate-800 [@media(pointer:coarse)]:min-h-[44px]">
            Filters{nFilters > 0 ? ` (${nFilters} active)` : ""}
          </summary>
          <div className="mt-2 grid grid-cols-2 gap-2 md:grid-cols-5">
            {selects.map((x) => (
              <label key={x.key} className="text-xs font-medium text-slate-600">
                {x.label}
                <select
                  value={filters[x.key]}
                  onChange={setFilter(x.key)}
                  className={`mt-0.5 block min-h-[44px] md:min-h-[32px] w-full min-w-0 rounded-md border px-2 py-1 text-sm [@media(pointer:coarse)]:min-h-[44px] ${filters[x.key] ? "border-sky-600 bg-sky-50" : "border-slate-200"}`}
                >
                  <option value="">{x.all}</option>
                  {x.opts.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </label>
            ))}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-slate-600">
            <span role="status">
              {nFilters > 0 ? `Showing ${rows.length} of ${loaded.length} visits in this date range` : `${loaded.length} ${loaded.length === 1 ? "visit" : "visits"} in this date range`}
            </span>
            {nFilters > 0 ? <button type="button" onClick={() => setFilters(NO_FILTERS)} className="font-medium text-sky-700 underline">Clear filters</button> : null}
          </div>
        </details>
      ) : null}
      {loaded.length > 0 ? <ExportMenu basename="billing-review" sheet="Billing review" disabled={rows.length === 0} rows={exportRowsData} columns={exportColumns}
        notes={[`Service dates: ${from} to ${to}`, `Visits shown: ${rows.length} of ${loaded.length}${nFilters > 0 ? " (filters applied)" : ""}`, "Worked, billable-eligible and approved are different measures: approved is the minutes a person approved for billing; approval is not payment."]} /> : null}
      {query.isLoading ? <p className="text-sm text-slate-500">Loading…</p> : null}
      {query.isError ? <p role="alert" className="text-sm text-red-700">{(query.error as Error).message}</p> : null}
      {approvalsQuery.isError ? <p role="alert" className="text-sm text-red-700">Approvals could not be loaded: {(approvalsQuery.error as Error).message}</p> : null}
      {notice ? <p role="status" className="text-sm text-emerald-800">{notice}</p> : null}
      {!query.isLoading && !query.isError && loaded.length === 0 ? <p className="text-sm text-slate-500">No signed or review visits in this range.</p> : null}
      {loaded.length > 0 && rows.length === 0 ? <p className="text-sm text-slate-500">No visits match these filters. <button type="button" onClick={() => setFilters(NO_FILTERS)} className="font-medium text-sky-700 underline">Clear filters</button></p> : null}
      {rows.length > 0 && narrow ? (
        <ul aria-label="Billing review visits" className="space-y-3">
          {rows.map((r) => (
            <li key={r.visitId} className="rounded-xl border border-slate-200 bg-og-card p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                {clientCell(r)}
                {statusPill(r)}
              </div>
              <p className="mt-1 text-sm text-slate-800">{r.caregiverName ?? "—"} · {serviceText(r)}</p>
              <p className="text-sm text-slate-800">{whenText(r)} · {minutesText(r)}</p>
              <div className="mt-2 text-sm">{approvalCell(r)}</div>
              <details className="mt-2 text-sm">
                <summary className="inline-flex min-h-[44px] cursor-pointer items-center text-og-accent underline">More</summary>
                <div className="space-y-2">
                  <div>{evidenceCell(r)}</div>
                  {canSeeMoney ? <p className="text-slate-700">Amount: {amountCell(r)}</p> : null}
                  {detailsCell(r)}
                </div>
              </details>
            </li>
          ))}
        </ul>
      ) : null}
      {rows.length > 0 && !narrow ? (
        <Card className="overflow-x-auto p-0">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              <tr>
                <SortTh sort={sort} column="client" className="px-2 py-0.5">Client</SortTh>
                <SortTh sort={sort} column="caregiver" className="px-2 py-0.5">Caregiver · service</SortTh>
                <SortTh sort={sort} column="when" kind="date" className="px-2 py-0.5">Date and time</SortTh>
                <SortTh sort={sort} column="worked" kind="number" className="px-2 py-0.5">Worked / billable</SortTh>
                <SortTh sort={sort} column="evidence" className="px-2 py-0.5">Evidence</SortTh>
                <SortTh sort={sort} column="approval" className="px-2 py-0.5">Approval</SortTh>
                {canSeeMoney ? <SortTh sort={sort} column="amount" kind="number" className="px-2 py-0.5">Amount</SortTh> : null}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.visitId} className="border-t border-slate-100 align-middle">
                  <td className="px-2 py-0.5"><div className="flex flex-wrap items-center gap-x-2"><span className="max-w-[11rem] break-words">{clientCell(r)}<RecordOffice code={r.clientCode} /></span><span className="whitespace-nowrap">{statusPill(r, true)}</span></div></td>
                  <td className="max-w-[11rem] px-2 py-0.5" title={`${r.caregiverName ?? "—"} · ${serviceText(r)}`}>{r.caregiverName ?? "—"} <span className="text-slate-600">· {serviceText(r)}</span></td>
                  <td className="px-2 py-0.5" title={`${formatUsDate(r.serviceDate)} ${timesText(r)}`}><span className="whitespace-nowrap">{formatUsDate(r.serviceDate)}</span> <span className="whitespace-nowrap text-slate-600">{timesText(r)}</span></td>
                  <td className="px-2 py-0.5" title={`${formatDuration(r.workedMinutes)}${approvableMinutes(r) !== r.workedMinutes ? ` · eligible ${formatDuration(approvableMinutes(r))}` : ""}`}>{formatDuration(r.workedMinutes)}{approvableMinutes(r) !== r.workedMinutes ? <span className="text-slate-600"> · eligible {formatDuration(approvableMinutes(r))}</span> : null}</td>
                  <td className="px-2 py-0.5"><div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">{evidenceCell(r)}{detailsCell(r, true)}</div></td>
                  <td className="px-2 py-0.5">{approvalCell(r)}</td>
                  {canSeeMoney ? <td className="px-2 py-0.5">{amountCell(r)}</td> : null}
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ) : null}
      {pending ? (
        <div className="fixed inset-0 z-30 flex justify-end bg-slate-900/30" data-testid="billing-drawer-backdrop">
        <aside role="dialog" aria-modal="true" aria-label={pending.kind === "approve" ? "Approve visit for billing" : "Void billing approval"} className="h-full w-full max-w-md overflow-y-auto bg-white p-4 shadow-xl" data-testid="billing-drawer">
          <VisitContext row={pending.kind === "approve" ? pending.row : loaded.find((x) => x.visitId === pending.approval.visitId) ?? null} approvals={(approvalsQuery.data ?? []).filter((a) => a.visitId === (pending.kind === "approve" ? pending.row.visitId : pending.approval.visitId))} canSeeMoney={canSeeMoney} when={whenText} service={serviceText} />
          <form onSubmit={(e) => { e.preventDefault(); void submitPending(); }} className="space-y-3">
            {pending.kind === "approve" ? (
              <BillingTimePanel pending={pending} tz={tz} onChange={(patch) => setPending({ ...pending, ...patch, error: null, saved: false })} />
            ) : (
              <>
                <p className="text-sm font-medium text-slate-900">Void the billing approval for visit {pending.approval.visitNumber ?? ""}</p>
                <InfoTip label="What happens when you void an approval">The approval stays in History with your reason. The visit shows as Voided and can be approved again.</InfoTip>
                <HelpLine>To correct an approved visit: void the approval first (with a reason), correct the visit, then approve it again. Nothing is deleted, and the original approval stays in the history.</HelpLine>
                <label className="block text-xs font-medium text-slate-600">
                  Reason (required)
                  <input value={pending.reason} maxLength={1000} onChange={(e) => setPending({ ...pending, reason: e.target.value, error: null })} className="mt-1 block w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
                </label>
              </>
            )}
            {pending.error ? <p role="alert" className="text-sm text-red-700">{pending.error}</p> : null}
            <div className="flex flex-wrap gap-2">
              <Button type="submit" disabled={pending.busy}>
                {pending.busy ? "Saving…" : pending.kind === "approve" ? "Approve billing" : "Void approval"}
              </Button>
              {pending.kind === "approve" ? <Button type="button" variant="secondary" disabled={pending.busy || !dirty} onClick={() => void submitPending(true)}>Save changes</Button> : null}
              <Button type="button" variant="secondary" disabled={pending.busy} onClick={() => confirmLeave(() => setPending(null), DRAWER)}>Cancel</Button>
              <UnsavedNote show={dirty && !pending.busy} />
            </div>
          </form>
        </aside>
        </div>
      ) : null}
      <LeaveGuard page="this billing form" />
      <RoundingSection from={from} to={to} refreshKey={approvalsQuery.dataUpdatedAt} />
      {signature ? (
        <Card>
          <div className="flex items-center justify-between">
            <p className="text-sm font-medium text-slate-900">Client signature</p>
            <button type="button" className="text-xs text-slate-500 underline" onClick={() => setSignature(null)}>Close</button>
          </div>
          {signature.error ? <p role="alert" className="mt-2 text-sm text-red-700">{signature.error}</p> : null}
          {signature.url ? <img src={signature.url} alt="Client signature for the selected visit" className="mt-3 max-h-48 rounded border border-slate-200 bg-og-card" /> : null}
          {!signature.url && !signature.error ? <p className="mt-2 text-sm text-slate-500">Loading…</p> : null}
        </Card>
      ) : null}
    </div>
  );
}

/** The visit the drawer is about, in words: names first, the visit number only as the audit reference. Worked, eligible and approved are different measures and are labelled as such. */
function VisitContext({ row, approvals, canSeeMoney, when, service }: { row: BillingReviewRow | null; approvals: BillingApprovalRow[]; canSeeMoney: boolean; when: (r: BillingReviewRow) => string; service: (r: BillingReviewRow) => string }) {
  if (!row) return null;
  const sorted = [...approvals].sort((a, b) => a.approvedAt.localeCompare(b.approvedAt));
  const active = [...sorted].reverse().find((x) => !x.voidedAt);
  return (
    <div className="mb-3 space-y-2 border-b border-slate-200 pb-3 text-sm" data-testid="billing-context">
      <p className="text-base font-semibold text-slate-950">{row.clientName ?? row.clientCode ?? "Client"}</p>
      <p className="text-slate-800">{row.caregiverName ?? "Caregiver not recorded"} · {service(row)}</p>
      <p className="text-slate-700">{when(row)}</p>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
        <dt className="text-slate-600">Worked</dt><dd>{formatDuration(row.workedMinutes)}</dd>
        <dt className="text-slate-600">Billable-eligible</dt><dd>{formatDuration(approvableMinutes(row))}</dd>
        <dt className="text-slate-600">Approved</dt><dd>{active ? formatDuration(active.approvedMinutes) : "Not approved"}</dd>
        {canSeeMoney ? <><dt className="text-slate-600">Amount</dt><dd>{active?.amountCents != null ? `$${(active.amountCents / 100).toFixed(2)}` : "—"}</dd></> : null}
      </dl>
      <HelpLine>Eligible is what the visit allows now (signature, authorization). Approved is what a person approved, fixed at that time.</HelpLine>
      {sorted.length > 0 ? (
        <div data-testid="approval-history"><p className="text-xs font-semibold text-slate-800">Approval history</p>
          <ul className="mt-1 space-y-1 text-xs text-slate-700">{sorted.map((a) => <li key={a.billingApprovalId}>Approved {formatDuration(a.approvedMinutes)} by {a.approvedByName}{a.voidedAt ? `; voided by ${a.voidedByName ?? "someone"}${a.voidReason ? `: ${a.voidReason}` : ""}` : ""}</li>)}</ul></div>
      ) : null}
      <p className="font-mono text-[11px] text-slate-500">Visit {row.visitNumber ?? "—"} (audit reference)</p>
    </div>
  );
}

type ApprovePending = Extract<Pending, { kind: "approve" }>;

/** The review panel: scheduled time, actual EVV time and the proposed billing time, one reason. Billing time never changes the EVV punches, the worked time or payroll. */
function BillingTimePanel({ pending, tz, onChange }: { pending: ApprovePending; tz: string; onChange: (patch: Partial<ApprovePending>) => void }) {
  const r = pending.row;
  const eligible = approvableMinutes(r);
  const window = pending.start && pending.end ? minutesBetween(r.serviceDate, pending.start, pending.end, tz) : null;
  const shown = window ?? (Number(pending.minutes) || 0);
  const needReason = reasonRequired(shown, eligible, !!r.shortVisit, !!r.exceedsScheduled);
  const field = "mt-1 block rounded-lg border border-slate-200 px-3 py-2 text-sm";
  return (
    <div className="space-y-3" data-testid="billing-time-panel">
      <p className="text-sm font-medium text-slate-900">Approve visit {r.visitNumber ?? ""} for billing</p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
        <dt className="text-slate-600">Scheduled</dt>
        <dd data-testid="scheduled-time">{r.scheduledStartsAt ? `${clockText(r.scheduledStartsAt, tz)} – ${clockText(r.scheduledEndsAt, tz)} · ${formatDuration(r.scheduledMinutes ?? 0)}` : "Not scheduled"}</dd>
        <dt className="text-slate-600">Actual (EVV)</dt>
        <dd data-testid="evv-time">{r.timeIn ? `${clockText(r.timeIn, tz)} – ${clockText(r.timeOut, tz)} · ${formatDuration(r.workedMinutes ?? 0)} worked` : `${formatDuration(r.workedMinutes ?? 0)} worked`}</dd>
        <dt className="text-slate-600">Eligible</dt>
        <dd>{formatDuration(eligible)}</dd>
      </dl>
      {r.shortVisit ? <p role="status" className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900" data-testid="short-visit-flag">Short visit ({formatDuration(r.workedMinutes ?? 0)}). It may be incomplete or entered by mistake. Confirm care was delivered and give a reason before approving.</p> : null}
      {r.exceedsScheduled ? <p role="status" className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900" data-testid="long-visit-flag">Ran {formatDuration((r.workedMinutes ?? 0) - (r.scheduledMinutes ?? 0))} longer than scheduled. Choose the time to bill; the worked time is kept.</p> : null}
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium text-slate-900">Billing time</legend>
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-xs font-medium text-slate-600">Billing start<input type="time" value={pending.start} onChange={(e) => onChange({ start: e.target.value, basis: "manual" })} className={field} /></label>
          <label className="text-xs font-medium text-slate-600">Billing end<input type="time" value={pending.end} onChange={(e) => onChange({ end: e.target.value, basis: "manual" })} className={field} /></label>
          <label className="text-xs font-medium text-slate-600">Total minutes<input inputMode="numeric" aria-label="Billing minutes" value={window !== null ? String(window) : pending.minutes} disabled={window !== null} onChange={(e) => onChange({ minutes: e.target.value, basis: "manual" })} className={`${field} w-28`} /></label>
        </div>
        <div className="flex flex-wrap gap-2">
          {r.scheduledMinutes ? <Button type="button" variant="secondary" onClick={() => onChange({ minutes: String(r.scheduledMinutes), start: "", end: "", basis: "scheduled_duration" })}>Use scheduled duration</Button> : null}
          <Button type="button" variant="secondary" onClick={() => onChange({ minutes: String(eligible), start: "", end: "", basis: "manual" })}>Use eligible time</Button>
          {pending.start || pending.end ? <Button type="button" variant="secondary" onClick={() => onChange({ start: "", end: "" })}>Clear times</Button> : null}
        </div>
      </fieldset>
      <label className="block text-xs font-medium text-slate-600">
        {needReason ? "Reason (required)" : "Reason (optional)"}
        <input value={pending.reason} maxLength={1000} onChange={(e) => onChange({ reason: e.target.value })} className={`${field} w-full`} />
      </label>
      {pending.saved ? <p role="status" className="text-sm text-emerald-800">Changes saved. Approve billing when you are ready.</p> : null}
    </div>
  );
}
