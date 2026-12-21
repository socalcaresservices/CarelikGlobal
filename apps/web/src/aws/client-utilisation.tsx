// "Client utilisation" on the Dashboard: one row per client for the chosen month, with search, a service filter, threshold bands and a sort.
// Selecting a row opens a Review Scheduling Opportunity panel with a link to that client's calendar. Nothing here calls, messages or schedules anyone.
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Card } from "@carelik/ui";
import { formatDuration } from "@/lib/service-verification";
import { useOrganization } from "@/providers/organization-provider";
import { ExportMenu } from "./export-menu";
import { useMonthChain } from "./month-chain-data";
import { useClients } from "./client-admin";
import { clientLabel } from "./name-label";
import { countyMatches, usePeopleFacets } from "./offices-data";
import { BANDS, clientRows, inBand, type Band, type ClientUtilRow, type Figures } from "./client-utilisation-model";
import { percent } from "./utilisation-history-model";

type SortKey = "name" | "authorized" | "worked" | "verified" | "billable" | "reserved" | "left" | "over" | "utilisation";
const COLUMNS = [["Client", "client"], ["Service", "services"], ["Authorised (h)", "authorizedH"], ["Worked (h)", "workedH"], ["Verified-delivered (h)", "verifiedH"], ["Billable-eligible (h)", "billableH"], ["Billing-approved (h)", "approvedH"], ["Scheduled / reserved (h)", "reservedH"], ["Hours left (h)", "leftH"], ["Over limit (h)", "overH"], ["Utilisation (verified)", "utilisationText"]] as const;
const h = (m: number | null) => (m === null ? "" : (m / 60).toFixed(1));
const dur = (m: number | null) => (m === null ? "—" : formatDuration(m));

function FigureCells({ f }: { f: Figures }) {
  return <>
    <td className="px-2 py-1 text-right">{dur(f.authorized)}</td><td className="px-2 py-1 text-right">{dur(f.worked)}</td><td className="px-2 py-1 text-right">{dur(f.verified)}</td>
    <td className="px-2 py-1 text-right">{dur(f.billable)}</td><td className="px-2 py-1 text-right">{dur(f.approved)}</td><td className="px-2 py-1 text-right">{dur(f.reserved)}</td>
    <td className="px-2 py-1 text-right">{dur(f.left)}</td>
    <td className={`px-2 py-1 text-right ${f.over > 0 ? "font-semibold text-red-700" : ""}`}>{f.over > 0 ? <span aria-hidden="true">● </span> : null}{dur(f.over)}</td>
    <td className="px-2 py-1 text-right">{percent(f.utilisation)}</td>
  </>;
}

export function ClientUtilisation({ month }: { month: string }) {
  const { hasPermission } = useOrganization();
  const [text, setText] = useState("");
  const [service, setService] = useState("all");
  const [band, setBand] = useState<Band>("all");
  const [sort, setSort] = useState<SortKey>("utilisation");
  const [picked, setPicked] = useState<string | null>(null);
  // County is the client's own service county (one per client), so it never double-counts. It appears only where the county data is live.
  const [county, setCounty] = useState("");
  const facets = usePeopleFacets(true);
  const [status, setStatus] = useState("all");
  const clients = useClients();
  const statusOf = useMemo(() => new Map((clients.data ?? []).map((c) => [c.clientId, c.status] as const)), [clients.data]);
  const q = useMonthChain(month);
  const services = useMemo(() => { const m = new Map<string, string>(); for (const r of q.data ?? []) m.set(r.serviceId, r.serviceName); return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1])); }, [q.data]);
  const all = useMemo(() => clientRows(q.data ?? [], service), [q.data, service]);
  const shown = useMemo(() => {
    const needle = text.trim().toLowerCase();
    const label = (r: ClientUtilRow) => clientLabel(r) ?? "";
    const list = all.filter((r) => inBand(r.utilisation, band) && countyMatches(county, facets.clientCounty.get(r.clientId)) && (status === "all" || statusOf.get(r.clientId) === status) && (!needle || `${label(r)} ${r.clientCode} ${r.serviceNames}`.toLowerCase().includes(needle)));
    const key = (r: ClientUtilRow) => sort === "name" ? 0 : sort === "utilisation" ? (r.utilisation ?? Infinity) : sort === "over" || sort === "left" ? (sort === "over" ? -r.over : r.left) : r[sort];
    return list.sort((a, b) => sort === "name" ? label(a).localeCompare(label(b)) : key(a) - key(b) || label(a).localeCompare(label(b)));
  }, [all, band, text, sort, county, facets.clientCounty, status, statusOf]);
  const counties = useMemo(() => [...new Set(facets.clientCounty.values())].sort((a, b) => a.localeCompare(b)), [facets.clientCounty]);
  if (!hasPermission("visits.read")) return null;
  const sel = shown.find((r) => r.clientId === picked) ?? null;
  const fig = (f: Figures) => ({ authorizedH: h(f.authorized), workedH: h(f.worked), verifiedH: h(f.verified), billableH: h(f.billable), approvedH: h(f.approved), reservedH: h(f.reserved), leftH: h(f.left), overH: h(f.over), utilisationText: percent(f.utilisation) });
  const exportRowsData = shown.flatMap((r) => [{ client: clientLabel(r) ?? "", services: r.services.length > 1 ? "All services" : r.serviceNames, ...fig(r) }, ...(r.services.length > 1 ? r.services.map((x) => ({ client: clientLabel(r) ?? "", services: x.serviceName, ...fig(x) })) : [])]);
  const field = "block min-h-11 rounded-md border border-og-line bg-og-card px-2 text-base text-og-ink md:min-h-8 md:text-sm";
  return (
    <Card className="space-y-2 p-3" data-testid="client-utilisation">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-og-ink">Client utilisation</h2>
        <ExportMenu basename={`client-utilisation-${month}`} sheet="Client utilisation" columns={COLUMNS} rows={exportRowsData} />
      </div>
      <details className="text-xs text-og-sub" data-testid="client-util-definitions"><summary className="min-h-11 cursor-pointer py-2 font-semibold md:min-h-6 md:py-0">What each column means</summary>
        <ul className="list-disc space-y-0.5 pl-5">
          <li><strong>Worked</strong>: time actually worked on visits.</li><li><strong>Verified-delivered</strong>: worked time with a client or representative confirmation.</li>
          <li><strong>Billable-eligible</strong>: signed visits and accepted late confirmations. Not an approval.</li><li><strong>Billing-approved</strong>: approved for billing by a person. “—” where your role cannot see it.</li>
          <li><strong>Hours left</strong> and <strong>Over limit</strong> are worked out for each authorization and never netted against each other; a negative balance is shown as Over limit.</li>
          <li>Utilisation is Verified-delivered ÷ Authorised, and “—” when there is no authorised time. A client with several services shows each service under the client’s totals. Location is not shown because services are not recorded against one office.</li>
        </ul></details>
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-xs font-semibold text-og-sub">Search<input value={text} onChange={(e) => setText(e.target.value)} className={field} placeholder="Name, code or service" /></label>
        <label className="text-xs font-semibold text-og-sub">Service<select value={service} onChange={(e) => setService(e.target.value)} className={field}><option value="all">All services</option>{services.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
        {facets.ready ? <label className="text-xs font-semibold text-og-sub">County<select value={county} onChange={(e) => setCounty(e.target.value)} className={field}><option value="">All counties</option>{counties.map((c) => <option key={c} value={c}>{c}</option>)}<option value="none">No county set</option></select></label> : null}
        {clients.data ? <label className="text-xs font-semibold text-og-sub">Client status<select value={status} onChange={(e) => setStatus(e.target.value)} className={field}><option value="all">All statuses</option><option value="active">Active</option><option value="inactive">Inactive</option><option value="discharged">Discharged</option></select></label> : null}
        <label className="text-xs font-semibold text-og-sub">Utilisation<select value={band} onChange={(e) => setBand(e.target.value as Band)} className={field}>{BANDS.map((b) => <option key={b.key} value={b.key}>{b.label}</option>)}</select></label>
        <label className="text-xs font-semibold text-og-sub">Sort by<select value={sort} onChange={(e) => setSort(e.target.value as SortKey)} className={field}>
          <option value="utilisation">Utilisation, lowest first</option><option value="available">Available, least first</option><option value="authorized">Authorised</option><option value="delivered">Delivered</option><option value="reserved">Scheduled / reserved</option><option value="name">Client name</option></select></label>
      </div>
      {q.isLoading ? <p className="text-sm text-og-sub">Loading clients…</p> : null}
      {q.isError ? <p data-testid="client-util-failed" className="text-sm text-red-700">Client utilisation could not be loaded. It is shown as unavailable, not as zero.</p> : null}
      {q.data && shown.length === 0 ? <p className="text-sm text-og-sub" data-testid="client-util-empty">No clients match.</p> : null}
      {shown.length > 0 ? (
        <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Client utilisation (scrolls sideways on small screens)">
          <table className="w-full min-w-[980px] border-collapse text-sm">
            <caption className="sr-only">Client utilisation for {month}</caption>
            <thead><tr className="border-b border-og-line text-left text-xs font-semibold text-og-sub"><th scope="col" className="py-1 pr-2">Client / service</th>{["Authorised", "Worked", "Verified-delivered", "Billable-eligible", "Billing-approved", "Scheduled / reserved", "Hours left", "Over limit", "Utilisation"].map((c) => <th key={c} scope="col" className="px-2 py-1 text-right">{c}</th>)}<th scope="col" className="py-1 pl-2"><span className="sr-only">Action</span></th></tr></thead>
            <tbody className="font-og-mono tabular-nums text-og-ink">
              {shown.flatMap((r) => [
                <tr key={r.clientId} className="border-b border-og-line" data-testid="client-util-row">
                  <th scope="row" className="py-1 pr-2 text-left font-sans font-semibold">{clientLabel(r)}<span className="block text-xs font-normal text-og-sub">{r.services.length > 1 ? `${r.services.length} services` : r.serviceNames}</span></th>
                  <FigureCells f={r} />
                  <td className="whitespace-nowrap py-1 pl-2 text-right font-sans"><Link className="mr-3 inline-flex min-h-11 items-center text-sm font-semibold text-og-link underline md:min-h-8" to={`/schedule?client=${encodeURIComponent(r.clientId)}`} data-testid="client-util-calendar">Calendar<span className="sr-only"> for {clientLabel(r)}</span></Link><button type="button" aria-pressed={picked === r.clientId} onClick={() => setPicked(picked === r.clientId ? null : r.clientId)} className="min-h-11 text-sm font-semibold text-og-link underline md:min-h-8">Review<span className="sr-only"> scheduling for {clientLabel(r)}</span></button></td>
                </tr>,
                ...(r.services.length > 1 ? r.services.map((x) => (
                  <tr key={`${r.clientId}-${x.serviceId}`} className="border-b border-og-line bg-og-page/50 text-xs" data-testid="client-util-service-row">
                    <th scope="row" className="py-1 pl-4 pr-2 text-left font-sans font-normal">{x.serviceName}</th>
                    <FigureCells f={x} />
                    <td />
                  </tr>)) : []),
              ])}
            </tbody>
          </table>
        </div>
      ) : null}
      {sel ? (
        <section aria-label="Review Scheduling Opportunity" data-testid="scheduling-review" className="space-y-1 rounded-md border border-og-line p-3 text-sm">
          <h3 className="font-semibold text-og-ink">Review Scheduling Opportunity: {clientLabel(sel)}</h3>
          <p className="text-og-sub">{sel.serviceNames}. Authorised {dur(sel.authorized)}, worked {dur(sel.worked)}, verified-delivered {dur(sel.verified)}, billable-eligible {dur(sel.billable)}, scheduled / reserved {dur(sel.reserved)}, hours left {dur(sel.left)}{sel.over > 0 ? `, over limit ${dur(sel.over)}` : ""} ({percent(sel.utilisation)} verified).</p>
          <p className="text-og-sub">Open the calendar to see which days are covered or unfilled. Nothing is scheduled, called or messaged from here, and no reason for unused hours is stated because none is recorded.</p>
          <Link className="inline-flex min-h-11 items-center font-semibold text-og-link underline md:min-h-8" to={`/schedule?client=${encodeURIComponent(sel.clientId)}`}>Open calendar</Link>
        </section>
      ) : null}
    </Card>
  );
}
