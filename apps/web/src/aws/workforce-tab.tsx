// Workforce (Dashboard tab): where the agency is losing service opportunities and which eligible caregivers can help.
//  1. Unfilled shifts in the next 7 days, each with its eligible caregivers (the existing matching rule), their remaining capacity and the link to the shift's coverage panel.
//  2. One caregiver table: approved services, this week's scheduled hours, remaining permitted capacity, compliance, availability on request.
// Nothing here assigns, messages or schedules anyone. The server still checks overlap, the hour policy and service approval on every assignment.
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { Card } from "@carelik/ui";
import { formatDuration } from "@/lib/service-verification";
import { useOrganization } from "@/providers/organization-provider";
import { addDays } from "./schedule-model";
import { useAgencyClock } from "./agency-clock";
import { useAwsApi } from "./aws-workspace";
import { caregiverName, useCaregivers } from "./care-team-admin";
import { nameWithCode } from "./name-label";
import { useAvailability } from "./readiness/queries";
import { weeklySummary } from "./readiness/format";
import { eligibleReplacements, type Matches } from "./replacement-model";
import type { Shift } from "./schedule-page";
import type { ComplianceHolds } from "./compliance/queries";
import { countyMatches, usePeopleFacets } from "./offices-data";
import { filterWorkforce, weekStartOf, workforceRows, type ApprovalLite, type Capacity, type LoadLite, type PolicyLite, type WorkforceRow } from "./workforce-model";

const field = "block min-h-11 rounded-md border border-og-line bg-og-card px-2 text-base text-og-ink md:min-h-8 md:text-sm";
const capText = (c: Capacity) => (c.remaining === null ? "No limit set" : c.remaining < 0 ? `Over by ${formatDuration(-c.remaining)}` : `${formatDuration(c.remaining)} left of ${formatDuration(c.weeklyLimit)}`);

function useWorkforceData() {
  const api = useAwsApi();
  const { activeOrganizationId, hasPermission } = useOrganization();
  const { today } = useAgencyClock();
  const from = weekStartOf(today), to = addDays(from, 6);
  const org = activeOrganizationId;
  const roster = useCaregivers();
  const approvals = useQuery({ queryKey: ["caregiver-services", org, "all"], enabled: !!org && hasPermission("caregiver_services.read"), queryFn: async () => (await api.get<{ approvals: ApprovalLite[] }>("/v1/caregiver-services", { organizationId: org })).approvals });
  const load = useQuery({ queryKey: ["aws-caregiver-load", org, from, to], enabled: !!org, queryFn: async () => (await api.get<{ load: LoadLite[] }>("/v1/caregiver-load", { organizationId: org, from, to })).load });
  const policy = useQuery({ queryKey: ["aws-work-hour-policy", org], enabled: !!org, queryFn: async () => (await api.get<{ policy: PolicyLite }>("/v1/work-hour-policy", { organizationId: org })).policy });
  const holds = useQuery({ queryKey: ["compliance-holds", org], enabled: !!org && hasPermission("readiness.read"), queryFn: async () => api.get<ComplianceHolds>("/v1/compliance/holds", { organizationId: org }) });
  return { roster, approvals, load, policy, holds, today };
}

function Eligible({ shift, caps }: { shift: Shift; caps: Map<string, Capacity> }) {
  const api = useAwsApi();
  const { activeOrganizationId } = useOrganization();
  const q = useQuery({
    queryKey: ["shift-matches", activeOrganizationId, shift.shiftId, shift.startsAt, shift.endsAt],
    enabled: !!activeOrganizationId && !!shift.serviceId,
    queryFn: async () => (await api.post<{ matches: Matches }>("/v1/matching/candidates", { organizationId: activeOrganizationId, serviceId: shift.serviceId, clientId: shift.clientId, intervals: [{ startsAt: shift.startsAt, endsAt: shift.endsAt }] })).matches,
  });
  if (q.isLoading) return <p role="status" className="text-xs text-og-sub">Looking for eligible caregivers…</p>;
  if (q.isError || !q.data) return <p className="text-xs text-red-700" data-testid="eligible-error">Eligible caregivers could not be loaded. They are not shown as none.</p>;
  const list = eligibleReplacements(q.data, shift.caregiverRecordId);
  if (list.length === 0) return <p className="text-xs text-og-sub" data-testid="no-eligible-caregiver">No eligible caregiver was found for this time (service approval, availability, compliance and overlap are all checked by the server).</p>;
  return (
    <ul className="space-y-0.5 text-xs" data-testid="eligible-list">
      {list.slice(0, 5).map((c) => {
        const cap = caps.get(c.caregiverRecordId);
        return <li key={c.caregiverRecordId}><strong className="text-og-ink">{c.name}</strong>{c.assignedToClient ? " · already works with this client" : ""} · {formatDuration(c.scheduledMinutesThatWeek)} scheduled that week{cap ? ` · ${capText(cap)}` : ""}</li>;
      })}
    </ul>
  );
}

function Unfilled({ caps, county, clientCounty, countyReady }: { caps: Map<string, Capacity>; county: string; clientCounty: ReadonlyMap<string, string>; countyReady: boolean }) {
  const api = useAwsApi();
  const { activeOrganizationId } = useOrganization();
  const { today, dayLabel, time } = useAgencyClock();
  const to = addDays(today, 7);
  const q = useQuery({ queryKey: ["aws-shifts", activeOrganizationId, today, to], enabled: !!activeOrganizationId, queryFn: async () => (await api.get<{ shifts: Shift[] }>("/v1/shifts", { organizationId: activeOrganizationId, from: today, to })).shifts });
  const [open, setOpen] = useState<string | null>(null);
  if (q.isLoading) return <p className="text-sm text-og-sub">Loading unfilled shifts…</p>;
  if (q.isError) return <p data-testid="unfilled-error" className="text-sm text-red-700">Unfilled shifts could not be loaded. They are not shown as none.</p>;
  const now = Date.now();
  if (county && !countyReady) return <p data-testid="unfilled-county-blocked" className="text-sm text-red-700">A county is selected but county data is not available right now, so unfilled shifts cannot be filtered. They are not shown unfiltered.</p>;
  const unfilled = (q.data ?? []).filter((s) => s.coverageState === "needs_coverage" && Date.parse(s.endsAt) >= now && countyMatches(county, clientCounty.get(s.clientId))).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  return (
    <section aria-label="Unfilled shifts" className="space-y-1" data-testid="unfilled-shifts">
      <h3 className="text-sm font-semibold text-og-ink">Unfilled shifts, next 7 days{county ? ` (clients in ${county === "none" ? "no county" : `${county} County`})` : ""}: <span className="font-og-mono tabular-nums">{unfilled.length}</span></h3>
      {unfilled.length === 0 ? <p className="text-sm text-og-sub">Every shift in the next 7 days has a caregiver.</p> : (
        <ul className="space-y-1">
          {unfilled.map((s) => (
            <li key={s.shiftId} className="rounded-md border border-og-line p-2 text-sm" data-testid="unfilled-shift">
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <span className="font-semibold text-og-ink">{s.clientName ?? s.clientCode} · {s.serviceName ?? "Service"} · {dayLabel(s.localDate)} {time(s.startsAt)}–{time(s.endsAt)}</span>
                <span className="flex flex-wrap gap-3">
                  <button type="button" aria-expanded={open === s.shiftId} onClick={() => setOpen(open === s.shiftId ? null : s.shiftId)} className="min-h-11 text-sm font-semibold text-og-link underline md:min-h-8">Eligible caregivers<span className="sr-only"> for {s.clientName ?? s.clientCode}</span></button>
                  <Link className="inline-flex min-h-11 items-center text-sm font-semibold text-og-link underline md:min-h-8" to={`/schedule?coverage=1&shift=${encodeURIComponent(s.shiftId)}&at=${encodeURIComponent(s.startsAt)}`}>Open the shift</Link>
                </span>
              </div>
              {open === s.shiftId ? <div className="mt-1"><Eligible shift={s} caps={caps} /></div> : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function AvailabilityLine({ caregiverRecordId }: { caregiverRecordId: string }) {
  const q = useAvailability(caregiverRecordId);
  if (q.isLoading) return <span className="text-xs text-og-sub">Loading availability…</span>;
  if (q.isError || !q.data) return <span className="text-xs text-red-700">Availability could not be loaded.</span>;
  return <span className="text-xs text-og-sub" data-testid="availability-line">{q.data.provided ? (weeklySummary(q.data.weekly).filter((d) => d.ranges.length > 0).map((d) => `${d.name} ${d.ranges.join(", ")}`).join(" · ") || "No weekly hours set.") : "No weekly availability provided yet."}{q.data.pending.length > 0 ? ` · ${q.data.pending.length} change${q.data.pending.length === 1 ? "" : "s"} awaiting review` : ""}</span>;
}

export function WorkforceTab() {
  const { hasPermission } = useOrganization();
  const d = useWorkforceData();
  const [f, setF] = useState({ text: "", serviceId: "all", status: "all", hasCapacity: false, complianceIssue: false });
  const [shownAvail, setShownAvail] = useState<string | null>(null);
  // A caregiver may serve several counties: ANY match counts (the same rule as every County filter). Shown only where the county data is live.
  // The county lives in the address (?county=) so the People cards above, the unfilled shifts and this table all use the SAME selection.
  const [params, setParams] = useSearchParams();
  const county = params.get("county") ?? "";
  const setCounty = (v: string) => { const n = new URLSearchParams(params); if (v) n.set("county", v); else n.delete("county"); setParams(n, { replace: true }); };
  const facets = usePeopleFacets(true);
  const counties = useMemo(() => [...new Set([...facets.caregiverCounties.values()].flat())].sort((a, b) => a.localeCompare(b)), [facets.caregiverCounties]);
  const policy = d.policy.data;
  const rows = useMemo(() => workforceRows(d.roster.data ?? [], d.approvals.data ?? [], d.load.data ?? [], policy, (d.holds.data?.holds ?? []).map((h) => ({ caregiverRecordId: h.caregiverRecordId, reasons: h.reasons })), d.today, caregiverName), [d.roster.data, d.approvals.data, d.load.data, policy, d.holds.data, d.today]);
  const caps = useMemo(() => new Map(rows.map((r) => [r.caregiverRecordId, r.capacity])), [rows]);
  const services = useMemo(() => { const m = new Map<string, string>(); for (const a of d.approvals.data ?? []) m.set(a.serviceId, a.serviceName); return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1])); }, [d.approvals.data]);
  const shown = useMemo(() => filterWorkforce(rows, f).filter((r) => countyMatches(county, facets.caregiverCounties.get(r.caregiverRecordId))).sort((a, b) => a.name.localeCompare(b.name)), [rows, f, county, facets.caregiverCounties]);
  if (!hasPermission("shifts.manage") && !hasPermission("visits.manage")) return null;
  const failed = [d.roster.isError && "caregivers", d.approvals.isError && "service approvals", d.load.isError && "scheduled hours", d.policy.isError && "the hour policy", d.holds.isError && "compliance holds"].filter(Boolean) as string[];
  return (
    <Card className="space-y-3 p-3" data-testid="workforce-tab">
      <h2 className="text-base font-semibold text-og-ink">Workforce</h2>
      <p className="text-xs text-og-sub">Who can cover unfilled care. Nothing is assigned, called or messaged from here; the server still checks service approval, availability, compliance, overlap and the hour policy when you assign someone.</p>
      <Unfilled caps={caps} county={county} clientCounty={facets.clientCounty} countyReady={facets.ready} />
      <section aria-label="Caregivers" className="space-y-2">
        <h3 className="text-sm font-semibold text-og-ink">Caregivers</h3>
        {failed.length > 0 ? <p data-testid="workforce-failed" className="text-sm text-red-700">Could not load {failed.join(", ")}. Those columns are shown as unavailable, not as empty or zero.</p> : null}
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs font-semibold text-og-sub">Search<input value={f.text} onChange={(e) => setF({ ...f, text: e.target.value })} className={field} placeholder="Name or code" /></label>
          <label className="text-xs font-semibold text-og-sub">Approved service<select value={f.serviceId} onChange={(e) => setF({ ...f, serviceId: e.target.value })} className={field}><option value="all">All services</option>{services.map(([id, n]) => <option key={id} value={id}>{n}</option>)}</select></label>
          {facets.ready ? <label className="text-xs font-semibold text-og-sub">County<select value={county} onChange={(e) => setCounty(e.target.value)} className={field}><option value="">All counties</option>{counties.map((c) => <option key={c} value={c}>{c}</option>)}<option value="none">No county set</option></select></label> : null}
          <label className="text-xs font-semibold text-og-sub">Status<select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })} className={field}><option value="all">All</option><option value="active">Active</option><option value="ready">Ready</option><option value="onboarding">Onboarding</option><option value="pending_documents">Pending documents</option><option value="inactive">Inactive</option></select></label>
          <label className="flex min-h-11 items-center gap-2 text-sm text-og-ink md:min-h-8"><input type="checkbox" checked={f.hasCapacity} onChange={(e) => setF({ ...f, hasCapacity: e.target.checked })} />Has capacity this week</label>
          <label className="flex min-h-11 items-center gap-2 text-sm text-og-ink md:min-h-8"><input type="checkbox" checked={f.complianceIssue} onChange={(e) => setF({ ...f, complianceIssue: e.target.checked })} />Compliance hold</label>
        </div>
        {d.roster.isLoading ? <p className="text-sm text-og-sub">Loading caregivers…</p> : null}
        {d.roster.data && shown.length === 0 ? <p className="text-sm text-og-sub" data-testid="workforce-empty">No caregivers match.</p> : null}
        {shown.length > 0 ? (
          <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Caregivers (scrolls sideways on small screens)">
            <table className="w-full min-w-[760px] border-collapse text-sm">
              <caption className="sr-only">Caregivers with approved services, this week's scheduled hours, remaining capacity and compliance</caption>
              <thead><tr className="border-b border-og-line text-left text-xs font-semibold text-og-sub"><th scope="col" className="py-1 pr-2">Caregiver</th><th scope="col" className="px-2 py-1">Approved services</th><th scope="col" className="px-2 py-1 text-right">Scheduled this week</th><th scope="col" className="px-2 py-1 text-right">Remaining capacity</th><th scope="col" className="px-2 py-1">Compliance</th><th scope="col" className="py-1 pl-2"><span className="sr-only">Availability</span></th></tr></thead>
              <tbody>
                {shown.map((r) => <Row key={r.caregiverRecordId} r={r} policy={policy} approvalsFailed={d.approvals.isError} holdsFailed={d.holds.isError} availOpen={shownAvail === r.caregiverRecordId} onAvail={() => setShownAvail(shownAvail === r.caregiverRecordId ? null : r.caregiverRecordId)} />)}
              </tbody>
            </table>
          </div>
        ) : null}
        <p className="text-xs text-og-sub" data-testid="workforce-county-note">County: caregivers match any county they serve; unfilled shifts and the client cards match the client's service county. The same selection applies to the cards above.</p>
        <p className="text-xs text-og-sub" data-testid="workforce-notes">Remaining capacity is the caregiver's own weekly limit, else the agency policy ({policy?.applies && policy.maxWeeklyMinutes ? `${formatDuration(policy.maxWeeklyMinutes)} a week` : "no weekly policy set"}); “No limit set” means none is recorded, not unlimited hours. Training and other documents are on each caregiver's record (Care team), not summarised here.</p>
      </section>
    </Card>
  );
}

function Row({ r, policy, approvalsFailed, holdsFailed, availOpen, onAvail }: { r: WorkforceRow; policy: PolicyLite | undefined; approvalsFailed: boolean; holdsFailed: boolean; availOpen: boolean; onAvail: () => void }) {
  void policy;
  const c = r.capacity;
  return (
    <>
      <tr className="border-b border-og-line" data-testid="workforce-row">
        <th scope="row" className="py-1 pr-2 text-left font-semibold text-og-ink"><Link className="underline" to={`/care-team/${r.caregiverRecordId}`}>{nameWithCode(r.name, r.caregiverCode, r.duplicateName)}</Link><span className="block text-xs font-normal capitalize text-og-sub">{r.status.replace("_", " ")}</span></th>
        <td className="px-2 py-1">{approvalsFailed ? "Unavailable" : r.services.length === 0 ? <span className="text-og-sub">None approved</span> : r.services.map((s) => <span key={s.serviceId} className="mr-1 inline-block rounded-full border border-og-line px-2 py-0.5 text-xs">{s.serviceName}</span>)}</td>
        <td className="px-2 py-1 text-right font-og-mono tabular-nums">{formatDuration(c.scheduled)}</td>
        <td className={`px-2 py-1 text-right font-og-mono tabular-nums ${c.over > 0 ? "font-semibold text-red-700" : ""}`}>{c.over > 0 ? <span aria-hidden="true">● </span> : null}{capText(c)}{c.enforced === "reports" ? <span className="block text-xs font-normal text-og-sub">limit is reported, not blocking</span> : null}</td>
        <td className="px-2 py-1">{holdsFailed ? "Unavailable" : r.hold ? <span className="font-semibold text-red-700"><span aria-hidden="true">● </span>On hold: {r.hold.reasons.map((x) => x.message || x.requirement).join("; ") || "see Compliance"}</span> : <span className="text-og-sub">No hold</span>}</td>
        <td className="py-1 pl-2 text-right"><button type="button" aria-expanded={availOpen} onClick={onAvail} className="min-h-11 text-sm font-semibold text-og-link underline md:min-h-8">Availability<span className="sr-only"> for {r.name}</span></button></td>
      </tr>
      {availOpen ? <tr className="border-b border-og-line"><td colSpan={6} className="px-2 py-1"><AvailabilityLine caregiverRecordId={r.caregiverRecordId} /></td></tr> : null}
    </>
  );
}

