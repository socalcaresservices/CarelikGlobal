// The Utilisation tab: ONE scope bar (range, county, client primary office, service, client status, programme) feeding the KPI cards, the client table and the exports.
// Scope lives in the address (?range=&from=&to=&county=&primaryOffice=&service=&status=&programme=) so a view can be shared and reloaded.
import { useHeaderOfficeOnly } from "./office-access-data";
import { useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import { useOrganization } from "@/providers/organization-provider";
import { ClientUtilisation } from "./client-utilisation";
import { HoursKpis } from "./dashboard-kpis";
import { PlannedUsageFollowUps } from "./planned-usage-followups";
import { useOffices } from "./offices-data";
import { DEFAULT_SCOPE, MULTIPLE, RANGES, UNASSIGNED, rangeMonths, scopeFromParams, scopeText, scopeToParams, type RangeKey, type Scope } from "./utilisation-scope";
import { useScopedRows } from "./utilisation-scope-data";
import { HelpLine } from "./ui/help-line";

const field = "block min-h-11 rounded-md border border-og-line bg-og-card px-2 text-base text-og-ink md:min-h-8 md:text-sm";
const label = "text-xs font-semibold text-og-sub";

export function UtilisationTab({ current }: { current: string }) {
  const { hasPermission } = useOrganization();
  const [params, setParams] = useSearchParams();
  const headerOnly = useHeaderOfficeOnly();   // the header box is then the only office control: an office left in the address is ignored
  const scope = useMemo(() => { const s = scopeFromParams(params); return headerOnly ? { ...s, office: "" } : s; }, [params, headerOnly]);
  const months = useMemo(() => rangeMonths(scope, current), [scope, current]);
  // The current month is always read too, so "Currently available" never depends on the chosen range.
  const fetchMonths = useMemo(() => [...new Set([...months, current])].sort(), [months, current]);
  const data = useScopedRows(scope, fetchMonths);
  const rangeRows = useMemo(() => data.rows.filter((r) => months.includes(r.month)), [data.rows, months]);
  const currentRows = useMemo(() => data.rows.filter((r) => r.month === current), [data.rows, current]);
  const failedRange = data.failedMonths.filter((m) => months.includes(m));
  const blockReason = data.payerBlocked ? "A payer filter is selected but payer data is not available right now (the authorization worklist is not live or failed to load), so totals cannot be filtered by payer." : null;
  const { offices } = useOffices(true);
  const set = (patch: Partial<Scope>) => setParams(scopeToParams(params, { ...scope, ...patch }), { replace: true });
  const counties = useMemo(() => [...new Set(data.ctx.clientCounty.values())].sort((a, b) => a.localeCompare(b)), [data.ctx.clientCounty]);
  const services = useMemo(() => [...new Map(data.all.map((r) => [r.serviceId, r.serviceName] as const)).entries()].sort((a, b) => a[1].localeCompare(b[1])), [data.all]);
  const programmes = useMemo(() => [...new Set(data.ctx.program?.values() ?? [])].sort((a, b) => a.localeCompare(b)), [data.ctx.program]);
  if (!hasPermission("visits.read")) return null;
  const names = { office: offices.find((o) => o.officeId === scope.office)?.name, service: services.find(([id]) => id === scope.service)?.[1] };
  const line = scopeText(scope, months, names);
  const customBad = scope.range === "custom" && months.length === 0;
  const pickRange = (range: RangeKey) => set(range === "custom" && !scope.from ? { range, from: current, to: current } : { range });
  return (
    <div className="min-w-0 max-w-full space-y-3" data-testid="utilisation-tab">
      <section aria-label="Filters" className="space-y-2 rounded-og border border-og-line bg-og-card p-3" data-testid="scope-bar">
        <div role="group" aria-label="Date range" className="flex flex-wrap items-end gap-1.5" data-testid="range-presets">
          {RANGES.map((r) => <button key={r.key} type="button" aria-pressed={scope.range === r.key} onClick={() => pickRange(r.key)} className={`min-h-11 rounded-full border px-3 text-sm md:min-h-8 ${scope.range === r.key ? "border-og-ink bg-og-ink text-white" : "border-og-line bg-og-card text-og-ink"}`}>{r.label}</button>)}
          {scope.range === "custom" ? <>
            <label className={label}>From month<input type="month" value={scope.from} max={current} onChange={(e) => set({ from: e.target.value })} className={field} data-testid="range-from" /></label>
            <label className={label}>To month<input type="month" value={scope.to} max={current} onChange={(e) => set({ to: e.target.value })} className={field} data-testid="range-to" /></label>
          </> : null}
        </div>
        <HelpLine>Ranges are whole calendar months added together month by month. Partial-month dates are not offered because authorised and available hours are only calculated per month.</HelpLine>
        {customBad ? <p className="text-sm text-red-700" data-testid="range-invalid">Choose both a From and a To month.</p> : null}
        <div className="flex flex-wrap items-end gap-2">
          {data.ready ? <label className={label}>County<select value={scope.county} onChange={(e) => set({ county: e.target.value })} className={field} data-testid="scope-county"><option value="">All counties</option>{counties.map((c) => <option key={c} value={c}>{c}</option>)}<option value="none">No county set</option></select></label> : null}
          {!headerOnly && offices.length > 0 ? <label className={label}>Client primary office<select value={scope.office} onChange={(e) => set({ office: e.target.value })} className={field} data-testid="scope-office"><option value="">All offices</option>{offices.map((o) => <option key={o.officeId} value={o.officeId}>{o.isActive ? o.name : `${o.name} (inactive)`}</option>)}<option value="none">Unassigned</option></select></label> : null}
          <label className={label}>Service<select value={scope.service} onChange={(e) => set({ service: e.target.value })} className={field} data-testid="scope-service"><option value="all">All services</option>{services.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
          {data.clientsLoaded ? <label className={label}>Client status<select value={scope.status} onChange={(e) => set({ status: e.target.value })} className={field} data-testid="scope-status"><option value="all">All statuses</option><option value="active">Active</option><option value="inactive">Inactive</option><option value="discharged">Discharged</option></select></label> : null}
          {data.programAvailable || scope.programme ? <label className={label}>Payer<select value={scope.programme} onChange={(e) => set({ programme: e.target.value })} className={field} data-testid="scope-programme"><option value="">All payers</option>{programmes.filter((p) => p !== MULTIPLE).map((p) => <option key={p} value={p}>{p}</option>)}<option value={MULTIPLE}>Multiple payers</option><option value={UNASSIGNED}>Not recorded</option></select></label> : <p className="text-xs text-og-sub" data-testid="programme-unavailable">Payer filter: not available in this environment yet (the payer comes from the authorization, via the authorization worklist). Nothing is guessed from client type.</p>}
          {JSON.stringify(scope) !== JSON.stringify(DEFAULT_SCOPE) ? <button type="button" onClick={() => setParams(scopeToParams(params, DEFAULT_SCOPE), { replace: true })} className="min-h-11 text-sm font-semibold text-og-link underline md:min-h-8">Reset filters</button> : null}
        </div>
        <details className="text-xs text-og-sub" data-testid="filter-meanings"><summary className="min-h-11 cursor-pointer py-2 font-semibold md:min-h-6 md:py-0">What each filter means</summary>
          <ul className="list-disc space-y-0.5 pl-5">
            <li><strong>Client primary office</strong>: the one office marked primary on the client. Each client is counted once.</li>
            <li><strong>Any associated office</strong> (the Location filter on the Operations tab): every office linked to the client, so a client with two offices counts under both.</li>
            <li>The office responsible for a shift is not recorded, so it is not used and nothing is attributed to it.</li>
            <li><strong>County</strong>: the client's service county.</li>
            <li><strong>Payer</strong>: the free-text payer entered on the authorization. It is not a programme or funding-source list. “Multiple payers” means that client's authorizations for a service carry different payers that month.</li>
          </ul></details>
      </section>
      <HoursKpis rows={rangeRows} currentRows={currentRows} months={months} current={current} scopeLine={line} failedMonths={failedRange} currentFailed={data.failedMonths.includes(current)} blockReason={blockReason} loading={data.loading} />
      <PlannedUsageFollowUps current={current} />
      <ClientUtilisation rows={rangeRows} current={current} months={months} blockReason={blockReason} scopeLine={line} exportName={`client-utilisation-${months[0] ?? "none"}${months.length > 1 ? `-to-${months[months.length - 1]}` : ""}`} failedMonths={failedRange} loading={data.loading} />
    </div>
  );
}
