import { useQuery, useQueryClient } from "@tanstack/react-query";
import { RecordOffice } from "./record-office";
import { useHeaderOffice, useHeaderOfficeOnly } from "./office-access-data";
import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Button, Card } from "@carelik/ui";
import { formatDuration, formatNumericDate, formatClockTime } from "@/lib/service-verification";
import { HOURS_EQUATION_TEXT, HOURS_TOTAL_NOTE } from "@/lib/hours-accounting";
import { useOrganization } from "@/providers/organization-provider";
import { agencyMonth, useAgencyClock } from "./agency-clock";
import { useAwsApi } from "./aws-workspace";
import type { ChainRow } from "./monthly-chain-report";
import { saveCsv } from "./save-csv";
import { Disclosure } from "./ui/disclosure";
import { AuditList } from "./ui/audit-list";
import { InfoTip } from "./ui/info-tip";
import { PageHeader } from "./ui/page-header";
import { Chart } from "./ui/chart";
import { hoursByService } from "./hours-by-service";
import { officeMatches, useClientOffices, useOffices } from "./offices-data";
import { HelpLine } from "./ui/help-line";

interface Performance {
  monthStart: string; monthEnd: string;
  counts: { shifts: number; coveredNow: number; uncoveredNow: number; callOuts: number; cancelled: number; noShow: number; endedWithoutRecord: number };
  utilization: { authorizedMinutes: number; committedMinutes: number; percent: number | null };
  missedVisits: null; missedVisitsNote: string; cancellationNote: string; noShowNote: string;
}
interface AuditReport { total: number; limit: number; offset: number; events: Array<{ occurredAt: string; action: string; actorName: string | null; entityType: string; reason: string | null; fields: string[] }>; note: string }

type SourceMetric = "authorized" | "billable" | "reserved" | "left" | "over" | "worked" | "confirmed";
type ReportTab = "hours" | "billing" | "performance" | "exports" | "audit";
const REPORT_TABS: ReadonlyArray<{ key: ReportTab; label: string }> = [
  { key: "hours", label: "Hours & authorizations" }, { key: "billing", label: "Billing readiness" }, { key: "performance", label: "Agency performance" },
  { key: "exports", label: "Exports" }, { key: "audit", label: "Audit evidence" },
];

const sum = (rows: ChainRow[], k: keyof ChainRow) => rows.reduce((t, r) => t + Number(r[k] ?? 0), 0);
const unavailable = (what: string) => <p role="status" className="text-sm text-red-700">{what} could not be loaded. It is shown as unavailable, not as zero.</p>;

function Section({ id, title, lead, children }: { id: string; title: string; lead: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={`${id}-h`} id={id} className="space-y-1">
      <div className="flex items-center gap-1.5"><h2 id={`${id}-h`} className="text-base font-semibold text-og-ink">{title}</h2><InfoTip label={`About ${title}`}>{lead}</InfoTip></div>
      {children}
    </section>
  );
}
const Fig = ({ label, value, tone, to }: { label: string; value: string | number; tone?: "red" | undefined; to?: string }) => (
  <div><dt className="text-xs text-og-sub">{label}</dt><dd className={`font-og-mono text-lg font-semibold tabular-nums ${tone === "red" ? "text-red-700" : "text-og-ink"}`}>{to ? <Link to={to} className="underline decoration-dotted underline-offset-4" aria-label={`${label} ${value}. Show the rows behind this total`}>{value}</Link> : value}</dd></div>
);

/** One area for the five Board 5 sections. Every figure comes from a server report; nothing here recalculates. */
export function ReportingPage() {
  const api = useAwsApi();
  const queryClient = useQueryClient();
  const { activeOrganizationId, hasPermission } = useOrganization();
  const { tz, today } = useAgencyClock();
  const [month, setMonth] = useState(() => agencyMonth(tz));
  // One subtab at a time, kept in the address (?tab=) so a reload, a back button and a shared link open the same one. Each subtab shows only its own section.
  const [search, setSearch] = useSearchParams();
  const tab: ReportTab = REPORT_TABS.some((t) => t.key === search.get("tab")) ? (search.get("tab") as ReportTab) : "hours";
  const chooseTab = (key: ReportTab) => { const next = new URLSearchParams(search); next.set("tab", key); next.delete("view"); setSearch(next, { replace: true }); };
  const monthStart = `${month}-01`;
  const valid = /^\d{4}-\d{2}$/.test(month);
  const canBill = hasPermission("billing.visits.read");
  const canExport = hasPermission("reports.export");
  const isOwner = hasPermission("organization.update");
  const enabled = !!activeOrganizationId && valid;
  const chain = useQuery({ queryKey: ["monthly-chain", activeOrganizationId, monthStart], enabled: enabled && hasPermission("visits.read"),
    queryFn: async () => (await api.get<{ rows: ChainRow[] }>("/v1/reports/monthly-chain", { organizationId: activeOrganizationId, monthStart })).rows });
  const perf = useQuery({ queryKey: ["agency-performance", activeOrganizationId, monthStart], enabled: enabled && (hasPermission("shifts.manage") || hasPermission("visits.manage")),
    queryFn: async () => (await api.get<{ performance: Performance }>("/v1/reports/agency-performance", { organizationId: activeOrganizationId, monthStart })).performance });
  // "All locations" (the agency's offices, 0110): one rule shared with every other Office filter. Offices only identify and filter; they never restrict who may read the agency's reports.
  const { offices, available: officesOn } = useOffices(true);
  const { byClientCode: officeByCode, ready: officeReady } = useClientOffices(officesOn);
  const headerOnly = useHeaderOfficeOnly();
  const headerOffice = useHeaderOffice();
  const office = headerOnly ? headerOffice : search.get("office") ?? "";
  const rowsLink = (metric: SourceMetric) => { const n = new URLSearchParams(search); n.set("tab", "hours"); n.set("rows", metric); return `?${n.toString()}`; };
  const chooseOffice = (v: string) => { const next = new URLSearchParams(search); if (v) next.set("office", v); else next.delete("office"); setSearch(next, { replace: true }); };
  const allRows = chain.data ?? [];
  const rows = officesOn && officeReady && office ? allRows.filter((r) => officeMatches(office, officeByCode.get(r.clientCode)?.slice(0, 1))) : allRows;
  // 0079: per-authorization buckets from the server; Over limit adds only the authorizations that are over (never offset against unused time).
  const hasHours = rows.length > 0 && rows.every((r) => r.hoursLeftMinutes !== undefined && r.hoursLeftMinutes !== null);
  const overTotal = rows.reduce((t, r) => t + Math.max(-Number(r.hoursLeftMinutes ?? r.remainingMinutes), 0), 0);
  const [exp, setExp] = useState<{ busy: boolean; error: string | null; done: string | null }>({ busy: false, error: null, done: null });
  async function exportReport(report: "billing_review" | "audit_report", params: Record<string, unknown>) {
    if (exp.busy) return;
    setExp({ busy: true, error: null, done: null });
    try {
      const r = await api.post<{ filename: string; csv: string; rowCount: number }>("/v1/exports", { organizationId: activeOrganizationId, report, params });
      saveCsv(r.filename, r.csv);
      setExp({ busy: false, error: null, done: `The server generated ${r.filename} (${r.rowCount} row${r.rowCount === 1 ? "" : "s"}) and recorded the export. Whether it reached this device is not recorded.` });
      await queryClient.invalidateQueries({ queryKey: ["report-exports"] });
    } catch (cause) {
      setExp({ busy: false, error: cause instanceof Error ? cause.message : "The export was not made. Nothing was downloaded.", done: null });
    }
  }
  return (
    <div className="max-w-4xl space-y-3">
      <PageHeader title="Reporting & billing" lead={<>Billing, hours, performance, exports and audit. Visit lists, the calendar and the review queues are under <Link className="underline" to="/service-verification/reports?view=overview">Reports</Link>.</>}
        action={<div className="flex flex-wrap items-center gap-3"><label className="flex items-center gap-2 text-xs font-semibold text-og-sub">Month<input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} className="block min-h-[44px] md:min-h-[32px] rounded-md border border-og-line bg-og-card px-3 text-sm text-og-ink" /></label>
          {!headerOnly && officesOn && officeReady && offices.length > 0 ? <label className="flex items-center gap-2 text-xs font-semibold text-og-sub">Location
            <select value={office} onChange={(e) => chooseOffice(e.target.value)} className="block min-h-[44px] rounded-md border border-og-line bg-og-card px-2 text-sm text-og-ink md:min-h-[32px]" data-testid="report-location">
              <option value="">All locations</option>
              {offices.map((o) => <option key={o.officeId} value={o.officeId}>{o.isActive ? o.name : `${o.name} (inactive)`}</option>)}
              <option value="none">No office</option>
            </select></label> : null}
        </div>} />

      {office && (tab === "performance" || tab === "exports" || tab === "audit") ? <div data-testid="location-note"><HelpLine>The location filter applies to the hours and billing figures. This section covers all locations.</HelpLine></div> : null}
      <div role="tablist" aria-label="Reports" className="flex flex-wrap gap-1.5" data-testid="report-tabs">
        {REPORT_TABS.map((t) => (
          <button key={t.key} type="button" role="tab" id={`report-tab-${t.key}`} aria-selected={tab === t.key} aria-controls="report-panel" onClick={() => chooseTab(t.key)}
            className={`min-h-[44px] rounded-full border px-3 text-sm md:min-h-[32px] ${tab === t.key ? "border-og-ink bg-og-ink text-white" : "border-og-line bg-og-card text-og-ink"}`}>{t.label}</button>
        ))}
      </div>
      <div role="tabpanel" id="report-panel" aria-labelledby={`report-tab-${tab}`} className="space-y-3">
      {tab === "billing" ? <Section id="billing-readiness" title="Billing readiness" lead="Visits by billing state this month.">
        {!hasPermission("visits.read") ? <p className="text-sm text-og-sub">Your role does not include this section.</p> : chain.isError ? unavailable("Billing readiness") : chain.isLoading ? <p className="text-sm text-og-sub">Loading…</p> : (
          <Card className="space-y-1.5" data-testid="billing-readiness">
            <dl className="grid grid-cols-2 gap-x-6 gap-y-2 md:grid-cols-5">
              <Fig label="Needs correction" value={sum(rows, "needsCorrectionVisits")} />
              <Fig label="Waiting for client" value={sum(rows, "waitingVisits")} />
              {canBill ? <Fig label="Ready for review" value={sum(rows, "readyForReviewVisits")} /> : null}
              {canBill ? <Fig label="Approved for billing" value={sum(rows, "approvedVisits")} /> : null}
              {canBill ? <Fig label="Voided approvals" value={sum(rows, "voidedApprovals")} /> : null}
            </dl>
            {!canBill ? <p className="text-xs text-og-sub">Ready-for-review and approved counts need billing access.</p> : null}
            <Disclosure summary="About these counts">
              <InfoTip label="Help">Approval is a person&apos;s decision and is not submission or payment. “Reviewed, not billable” visits are a separate outcome ({formatDuration(sum(rows, "reviewedNotBillableMinutes"))}) and are never counted as ready or approved. There is no submitted or billed state.</InfoTip>
            </Disclosure>
            {canBill ? <Link className="inline-flex min-h-[44px] items-center font-semibold text-og-link underline md:min-h-[28px]" to="/billing-review">Open billing review</Link> : null}
          </Card>
        )}
      </Section> : null}

      {tab === "hours" ? <Section id="authorized-delivered" title="Authorized vs delivered hours" lead="Worked, confirmed and billable hours against authorization.">
        {!hasPermission("visits.read") ? null : chain.isError ? unavailable("Authorized and delivered hours") : chain.isLoading ? <p className="text-sm text-og-sub">Loading…</p> : (
          <Card className="space-y-1.5" data-testid="authorized-delivered">
            <dl className="grid grid-cols-2 gap-x-6 gap-y-2 md:grid-cols-4">
              <Fig label="Authorized" to={rowsLink("authorized")} value={formatDuration(sum(rows, "authorizedMinutes"))} />
              <Fig label="Billable" to={rowsLink("billable")} value={formatDuration(hasHours ? sum(rows, "hoursBillableMinutes") : sum(rows, "billableMinutes"))} />
              {sum(rows, "hoursRoundingMinutes") !== 0 ? <Fig label="Rounding" value={formatDuration(Math.abs(sum(rows, "hoursRoundingMinutes")))} /> : null}
              {hasHours ? <Fig label="Pending" value={formatDuration(sum(rows, "hoursPendingMinutes"))} /> : null}
              <Fig label="Reserved" to={rowsLink("reserved")} value={formatDuration(hasHours ? sum(rows, "hoursReservedMinutes") : sum(rows, "reservedMinutes"))} />
              <Fig label="Hours left" to={rowsLink("left")} value={formatDuration(rows.reduce((t, r) => t + Math.max(Number(r.hoursLeftMinutes ?? r.remainingMinutes), 0), 0))} />
              {overTotal > 0 ? <Fig label="Over limit" to={rowsLink("over")} value={formatDuration(overTotal)} tone="red" /> : null}
              <Fig label="Worked" to={rowsLink("worked")} value={formatDuration(sum(rows, "workedMinutes"))} />
              <Fig label="Confirmed" to={rowsLink("confirmed")} value={formatDuration(sum(rows, "confirmedMinutes"))} />
              {sum(rows, "hoursWorkedNotBillableMinutes") > 0 ? <Fig label="Worked, not billable" value={formatDuration(sum(rows, "hoursWorkedNotBillableMinutes"))} /> : null}
            </dl>
            <Disclosure summary="How these add up"><p>{HOURS_EQUATION_TEXT} {HOURS_TOTAL_NOTE}</p></Disclosure>
            {rows.some((r) => !r.reservedOk || r.visitsOk === false || !r.balanceOk) ? <p role="status" className="text-sm font-semibold text-amber-900">A check on the full-chain report did not add up. Open it to see the difference.</p> : null}
            <Link className="inline-flex min-h-[44px] items-center font-semibold text-og-link underline md:min-h-[28px]" to="/service-verification/reports?view=reconciliation">Full chain by client and authorization</Link>
          <HoursBreakdown rows={rows} hasHours={hasHours} />
          <HoursSourceRows rows={rows} hasHours={hasHours} />
          </Card>
        )}
      </Section> : null}

      {tab === "performance" ? <Section id="agency-performance" title="Agency performance" lead="Counts of what is recorded, each with its definition. A missed-visits figure is not published.">
        {!(hasPermission("shifts.manage") || hasPermission("visits.manage")) ? <p className="text-sm text-og-sub">Your role does not include this section.</p> : perf.isError ? unavailable("Agency performance") : perf.isLoading ? <p className="text-sm text-og-sub">Loading…</p> : perf.data ? (
          <Card className="space-y-1.5" data-testid="agency-performance">
            <dl className="grid grid-cols-2 gap-x-6 gap-y-2 md:grid-cols-4">
              <Fig label="Shifts this month" value={perf.data.counts.shifts} />
              <Fig label="Uncovered, still to come" value={perf.data.counts.uncoveredNow} tone={perf.data.counts.uncoveredNow ? "red" : undefined} />
              <Fig label="Call-outs" value={perf.data.counts.callOuts} />
              <Fig label="Cancelled" value={perf.data.counts.cancelled} />
              <Fig label="No-show" value={perf.data.counts.noShow} />
              <Fig label="Ended, no visit record" value={perf.data.counts.endedWithoutRecord} />
              <Fig label="Utilization" value={perf.data.utilization.percent === null ? "Not available" : `${perf.data.utilization.percent}%`} />
              <div><dt className="text-xs text-og-sub">Missed visits</dt><dd data-testid="missed-visits" className="text-sm font-semibold text-og-ink">Not published</dd></div>
            </dl>
            <Disclosure summary="Definitions and what is not measured">
              <InfoTip label="Help">Shifts are counted by their start date in the agency&apos;s time zone. Uncovered means a scheduled shift that has not ended and has no caregiver, including one whose caregiver called out.</InfoTip>
              <InfoTip label="Help">Utilization is committed time (billable + approved rounding adjustments + reserved) divided by authorized time, rounded down.</InfoTip>
              <p className="mt-1" data-testid="missed-note">{perf.data.missedVisitsNote}</p>
              <p className="mt-1">{perf.data.cancellationNote}</p>
              <p className="mt-1">{perf.data.noShowNote}</p>
              <InfoTip label="Help">“Ended, no visit record” is the list on Schedule and Home waiting for a person to decide what happened. It does not say the caregiver failed to go.</InfoTip>
            </Disclosure>
          </Card>
        ) : null}
      </Section> : null}

      {tab === "exports" ? <Section id="reports-exports" title="Reports and exports" lead="Every export is made by the server and recorded. The record shows the file was generated, not that it was saved.">
        <Card className="space-y-1.5">
          <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            <li><Link className="font-semibold text-og-link underline" to="/service-verification/reports?view=overview">Reports overview</Link></li>
            <li><Link className="font-semibold text-og-link underline" to="/service-verification/reports?view=calendar">Client monthly calendar</Link></li>
            <li><Link className="font-semibold text-og-link underline" to="/service-verification/reports?view=reconciliation">Monthly hours and billing (full chain)</Link></li>
            <li><Link className="font-semibold text-og-link underline" to="/service-verification/reports?view=corrections">Correction history</Link></li>
          </ul>
          {canExport && canBill ? <Button type="button" variant="secondary" className="min-h-11" loading={exp.busy} disabled={exp.busy || !valid} onClick={() => void exportReport("billing_review", { monthStart })}>Export billing review (CSV, server-made, recorded)</Button> : null}
          {!canExport ? <p className="text-xs text-og-sub">Your role can read these reports but not export them.</p> : null}
          {exp.error ? <p role="alert" className="text-sm text-red-700">{exp.error}</p> : null}
          {exp.done ? <p role="status" className="text-sm text-emerald-800">{exp.done}</p> : null}
        </Card>
      </Section> : null}

      {tab === "audit" ? <Section id="audit-evidence" title="Compliance and audit evidence" lead="Corrections, supporting records and the audit trail. The audit report is for the agency owner.">
        <Card className="space-y-1.5">
          <Link className="font-semibold text-og-link underline" to="/service-verification/reports?view=corrections">Correction history and supporting records</Link>
          {isOwner ? <AuditReportPanel today={today} canExport={canExport} onExport={(p) => exportReport("audit_report", p)} busy={exp.busy} /> : <p className="text-sm text-og-sub">The audit report is available to the agency owner.</p>}
        </Card>
      </Section> : null}
      </div>
    </div>
  );
}

function AuditReportPanel({ today, canExport, onExport, busy }: { today: string; canExport: boolean; onExport: (p: Record<string, unknown>) => void; busy: boolean }) {
  const api = useAwsApi();
  const { activeOrganizationId } = useOrganization();
  const back = (n: number) => new Date(Date.parse(`${today}T12:00:00Z`) - n * 864e5).toISOString().slice(0, 10);
  const [from, setFrom] = useState(back(7));
  const [to, setTo] = useState(today);
  const [prefix, setPrefix] = useState("");
  const [page, setPage] = useState(0);
  const okRange = from <= to;
  const q = useQuery({
    queryKey: ["audit-report", activeOrganizationId, from, to, prefix, page], enabled: !!activeOrganizationId && okRange,
    queryFn: async () => (await api.get<{ report: AuditReport }>("/v1/reports/audit", { organizationId: activeOrganizationId, dateFrom: from, dateTo: to, ...(prefix.trim() ? { actionPrefix: prefix.trim() } : {}), limit: "25", offset: String(page * 25) })).report,
  });
  return (
    <div className="space-y-1.5" data-testid="audit-report">
      <div className="grid grid-cols-2 gap-x-2 gap-y-1 md:grid-cols-4">
        <label className="text-xs font-medium text-og-sub">From<input type="date" value={from} onChange={(e) => { setFrom(e.target.value); setPage(0); }} className="block min-h-11 w-full rounded-md border border-og-line bg-og-card px-2 text-sm md:min-h-8 text-og-ink" /></label>
        <label className="text-xs font-medium text-og-sub">To<input type="date" value={to} onChange={(e) => { setTo(e.target.value); setPage(0); }} className="block min-h-11 w-full rounded-md border border-og-line bg-og-card px-2 text-sm md:min-h-8 text-og-ink" /></label>
        <label className="col-span-2 text-xs font-medium text-og-sub">Action starts with (optional)<input value={prefix} placeholder="client." onChange={(e) => { setPrefix(e.target.value.toLowerCase()); setPage(0); }} className="block min-h-11 w-full rounded-md border border-og-line bg-og-card px-2 text-sm md:min-h-8 text-og-ink" /></label>
      </div>
      {!okRange ? <p role="alert" className="text-sm text-red-700">The start date must not be after the end date.</p> : null}
      {q.isError ? <p role="alert" className="text-sm text-red-700">The audit report could not be loaded. {(q.error as Error).message}</p> : null}
      {q.data ? (
        <>
          <p className="text-sm text-og-ink">{q.data.total} event{q.data.total === 1 ? "" : "s"} · showing {q.data.events.length}</p>
          <div data-testid="audit-events">
            <AuditList label="Audit events" maxHeightClass="max-h-72" rows={q.data.events.map((e, n) => ({
              id: String(n), when: `${formatNumericDate(e.occurredAt)} ${formatClockTime(e.occurredAt)}`, who: e.actorName, summary: e.action.replace(/[._]/g, " "),
              detail: <span data-testid="audit-event">{e.action.replace(/[._]/g, " ")}{e.actorName ? ` · ${e.actorName}` : ""} · {e.entityType.replace(/_/g, " ")}{e.fields.length ? ` · changed: ${e.fields.join(", ").replace(/_/g, " ")}` : ""}{e.reason ? ` · ${e.reason}` : ""}</span>,
            }))} />
          </div>
          <p className="text-xs text-og-sub">{q.data.note}</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="secondary" className="min-h-11" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</Button>
            <Button type="button" variant="secondary" className="min-h-11" disabled={(page + 1) * 25 >= q.data.total} onClick={() => setPage(page + 1)}>Next</Button>
            {canExport ? <Button type="button" variant="secondary" className="min-h-11" loading={busy} disabled={busy || !okRange} onClick={() => onExport({ dateFrom: from, dateTo: to, ...(prefix.trim() ? { actionPrefix: prefix.trim() } : {}) })}>Export audit report (CSV, server-made, recorded)</Button> : null}
          </div>
        </>
      ) : null}
    </div>
  );
}


/** Hours by service for the month: ONE data set (`byService`), drawn as a chart or listed as a table. The metric choice and the view choice (kept in `?view=`) change how it is drawn, never what it holds. */
const HOURS_METRICS = [
  { key: "authorized", label: "Authorized" }, { key: "worked", label: "Worked" }, { key: "billable", label: "Billable" }, { key: "left", label: "Hours left" },
] as const;
type HoursMetric = (typeof HOURS_METRICS)[number]["key"];
function HoursBreakdown({ rows, hasHours }: { rows: ChainRow[]; hasHours: boolean }) {
  const [search, setSearch] = useSearchParams();
  const [metric, setMetric] = useState<HoursMetric>("worked");
  const view = search.get("view") === "table" ? "table" : "chart";
  const byService = hoursByService(rows, hasHours);
  if (byService.length === 0) return null;
  const choose = (v: "chart" | "table") => { const next = new URLSearchParams(search); next.set("view", v); setSearch(next, { replace: true }); };
  const label = HOURS_METRICS.find((x) => x.key === metric)!.label;
  const data = byService.map((e) => ({ label: e.serviceName, value: e[metric], display: formatDuration(e[metric]) }));
  const total = (k: HoursMetric) => byService.reduce((t, e) => t + e[k], 0);
  return (
    <div className="space-y-2 border-t border-og-line pt-2" data-testid="hours-by-service">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5"><h3 className="text-sm font-semibold text-og-ink">Hours by service</h3><InfoTip label="About Hours by service">Hours by service for the selected month.</InfoTip></div>
        <div role="group" aria-label="View" className="flex gap-1.5">
          {(["chart", "table"] as const).map((v) => (
            <button key={v} type="button" aria-pressed={view === v} onClick={() => choose(v)} className={`min-h-[44px] rounded-full border px-3 text-sm md:min-h-[32px] ${view === v ? "border-og-ink bg-og-ink text-white" : "border-og-line bg-og-card text-og-ink"}`}>{v === "chart" ? "Chart" : "Table"}</button>
          ))}
        </div>
      </div>
      {view === "chart" ? <>
        <label className="flex items-center gap-2 text-xs font-semibold text-og-sub">Show
          <select value={metric} onChange={(e) => setMetric(e.target.value as HoursMetric)} className="block min-h-[44px] rounded-md border border-og-line bg-og-card px-2 text-sm text-og-ink md:min-h-[32px]">
            {HOURS_METRICS.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
          </select>
        </label>
        <Chart title={`${label} hours by service`} data={data} shape="categories" unit={`${label.toLowerCase()} hours`} total={formatDuration(total(metric))} />
      </> : (
        <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Hours by service (scrolls sideways on small screens)">
          <table className="w-full min-w-[420px] border-collapse text-sm">
            <caption className="sr-only">Hours by service for the selected month</caption>
            <thead><tr className="border-b border-og-line text-left text-xs font-semibold text-og-sub"><th scope="col" className="py-1 pr-2">Service</th>{HOURS_METRICS.map((x) => <th key={x.key} scope="col" className="px-2 py-1 text-right">{x.label}</th>)}</tr></thead>
            <tbody className="font-og-mono tabular-nums text-og-ink">
              {byService.map((e) => <tr key={e.serviceId} className="border-b border-og-line"><th scope="row" className="py-1 pr-2 text-left font-sans font-semibold">{e.serviceName}</th>{HOURS_METRICS.map((x) => <td key={x.key} className="px-2 py-1 text-right">{formatDuration(e[x.key])}</td>)}</tr>)}
            </tbody>
            <tfoot><tr className="font-semibold text-og-ink"><th scope="row" className="py-1 pr-2 text-left">All services</th>{HOURS_METRICS.map((x) => <td key={x.key} className="px-2 py-1 text-right font-og-mono tabular-nums">{formatDuration(total(x.key))}</td>)}</tr></tfoot>
          </table>
        </div>
      )}
      <HelpLine>Each total is the sum of its authorization rows. <Link className="font-semibold text-og-link underline" to="/service-verification/reports?view=reconciliation">See the rows: monthly hours by client and authorization</Link></HelpLine>
    </div>
  );
}


/** The authorization rows behind every hours total on this tab: the totals above are exactly the sums of these rows. A total's link opens this list sorted by that figure. */
const SOURCE_COLUMNS: ReadonlyArray<{ key: SourceMetric; label: string }> = [
  { key: "authorized", label: "Authorized" }, { key: "worked", label: "Worked" }, { key: "confirmed", label: "Confirmed" }, { key: "billable", label: "Billable" },
  { key: "reserved", label: "Reserved" }, { key: "left", label: "Hours left" }, { key: "over", label: "Over limit" },
];
function sourceValue(r: ChainRow, k: SourceMetric, hasHours: boolean): number {
  switch (k) {
    case "authorized": return Number(r.authorizedMinutes ?? 0);
    case "worked": return Number(r.workedMinutes ?? 0);
    case "confirmed": return Number(r.confirmedMinutes ?? 0);
    case "billable": return Number((hasHours ? r.hoursBillableMinutes : r.billableMinutes) ?? 0);
    case "reserved": return Number((hasHours ? r.hoursReservedMinutes : r.reservedMinutes) ?? 0);
    case "left": return Math.max(Number(r.hoursLeftMinutes ?? r.remainingMinutes ?? 0), 0);
    case "over": return Math.max(-Number(r.hoursLeftMinutes ?? r.remainingMinutes ?? 0), 0);
  }
}
function HoursSourceRows({ rows, hasHours }: { rows: ChainRow[]; hasHours: boolean }) {
  const [search] = useSearchParams();
  const asked = SOURCE_COLUMNS.find((c) => c.key === search.get("rows"));
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => { if (asked) ref.current?.scrollIntoView?.({ block: "start" }); }, [asked]);
  if (rows.length === 0) return null;
  const ordered = [...rows].sort((a, b) => asked ? sourceValue(b, asked.key, hasHours) - sourceValue(a, asked.key, hasHours) : `${a.clientCode}${a.serviceName}`.localeCompare(`${b.clientCode}${b.serviceName}`));
  const total = (k: SourceMetric) => rows.reduce((t, r) => t + sourceValue(r, k, hasHours), 0);
  return (
    <details ref={ref} open={!!asked} key={asked?.key ?? "closed"} id="hours-source-rows" data-testid="hours-source-rows" className="border-t border-og-line pt-2">
      <summary className="flex min-h-[44px] cursor-pointer items-center text-sm font-semibold text-og-ink md:min-h-[32px]">Show the {rows.length} authorization {rows.length === 1 ? "row" : "rows"} behind these totals{asked ? ` (largest ${asked.label.toLowerCase()} first)` : ""}</summary>
      <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Authorization rows behind the hours totals (scrolls sideways on small screens)">
        <table className="w-full min-w-[640px] border-collapse text-sm">
          <caption className="sr-only">Authorization rows for the selected month</caption>
          <thead><tr className="border-b border-og-line text-left text-xs font-semibold text-og-sub"><th scope="col" className="py-1 pr-2">Client</th><th scope="col" className="px-2 py-1">Service</th>{SOURCE_COLUMNS.map((c) => <th key={c.key} scope="col" className={`px-2 py-1 text-right ${asked?.key === c.key ? "text-og-ink underline" : ""}`}>{c.label}</th>)}</tr></thead>
          <tbody className="font-og-mono tabular-nums text-og-ink">
            {ordered.map((r) => <tr key={`${r.clientId}-${r.authorizationLineageId}-${r.periodStart}`} className="border-b border-og-line" data-testid="source-row"><th scope="row" className="py-1 pr-2 text-left font-sans font-semibold">{r.clientName ?? r.clientCode}<RecordOffice clientId={r.clientId} /></th><td className="px-2 py-1 font-sans">{r.serviceName}</td>{SOURCE_COLUMNS.map((c) => <td key={c.key} className={`px-2 py-1 text-right ${asked?.key === c.key ? "font-semibold" : ""}`}>{formatDuration(sourceValue(r, c.key, hasHours))}</td>)}</tr>)}
          </tbody>
          <tfoot><tr className="font-semibold text-og-ink"><th scope="row" colSpan={2} className="py-1 pr-2 text-left">All rows</th>{SOURCE_COLUMNS.map((c) => <td key={c.key} className="px-2 py-1 text-right font-og-mono tabular-nums" data-testid={`source-total-${c.key}`}>{formatDuration(total(c.key))}</td>)}</tr></tfoot>
        </table>
      </div>
      <p className="mt-1 text-xs text-og-sub"><Link className="font-semibold text-og-link underline" to="/service-verification/reports?view=reconciliation">Open the monthly reconciliation for each client and authorization</Link></p>
    </details>
  );
}
