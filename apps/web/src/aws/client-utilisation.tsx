// "Client utilisation" on the Dashboard: one row per client for the chosen month, with search, a service filter, threshold bands and a sort.
// Selecting a row opens a Review Scheduling Opportunity panel with a link to that client's calendar. Nothing here calls, messages or schedules anyone.
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Card } from "@carelik/ui";
import { formatDuration } from "@/lib/service-verification";
import { useOrganization } from "@/providers/organization-provider";
import { useAwsApi } from "./aws-workspace";
import { ExportMenu } from "./export-menu";
import type { ChainRow } from "./monthly-chain-report";
import { clientLabel } from "./name-label";
import { BANDS, clientRows, inBand, type Band, type ClientUtilRow } from "./client-utilisation-model";
import { percent } from "./utilisation-history-model";

type SortKey = "name" | "authorized" | "delivered" | "reserved" | "available" | "utilisation";
const COLUMNS = [["Client", "client"], ["Service", "services"], ["Authorised (h)", "authorizedH"], ["Delivered (h)", "deliveredH"], ["Scheduled / reserved (h)", "reservedH"], ["Available (h)", "availableH"], ["Utilisation", "utilisationText"]] as const;
const h = (m: number) => (m / 60).toFixed(1);

export function ClientUtilisation({ month }: { month: string }) {
  const api = useAwsApi();
  const { activeOrganizationId, hasPermission } = useOrganization();
  const [text, setText] = useState("");
  const [service, setService] = useState("all");
  const [band, setBand] = useState<Band>("all");
  const [sort, setSort] = useState<SortKey>("utilisation");
  const [picked, setPicked] = useState<string | null>(null);
  const monthStart = `${month}-01`;
  const q = useQuery({ queryKey: ["monthly-chain", activeOrganizationId, monthStart], enabled: !!activeOrganizationId && hasPermission("visits.read"),
    queryFn: async () => (await api.get<{ rows: ChainRow[] }>("/v1/reports/monthly-chain", { organizationId: activeOrganizationId, monthStart })).rows });
  const services = useMemo(() => { const m = new Map<string, string>(); for (const r of q.data ?? []) m.set(r.serviceId, r.serviceName); return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1])); }, [q.data]);
  const all = useMemo(() => clientRows(q.data ?? [], service), [q.data, service]);
  const shown = useMemo(() => {
    const needle = text.trim().toLowerCase();
    const label = (r: ClientUtilRow) => clientLabel(r) ?? "";
    const list = all.filter((r) => inBand(r.utilisation, band) && (!needle || `${label(r)} ${r.clientCode} ${r.services}`.toLowerCase().includes(needle)));
    const key = (r: ClientUtilRow) => sort === "name" ? 0 : sort === "utilisation" ? (r.utilisation ?? Infinity) : r[sort];
    return list.sort((a, b) => sort === "name" ? label(a).localeCompare(label(b)) : key(a) - key(b) || label(a).localeCompare(label(b)));
  }, [all, band, text, sort]);
  if (!hasPermission("visits.read")) return null;
  const sel = shown.find((r) => r.clientId === picked) ?? null;
  const exportRowsData = shown.map((r) => ({ client: clientLabel(r) ?? "", services: r.services, authorizedH: h(r.authorized), deliveredH: h(r.delivered), reservedH: h(r.reserved), availableH: h(r.available), utilisationText: percent(r.utilisation) }));
  const field = "block min-h-11 rounded-md border border-og-line bg-og-card px-2 text-base text-og-ink md:min-h-8 md:text-sm";
  return (
    <Card className="space-y-2 p-3" data-testid="client-utilisation">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-og-ink">Client utilisation</h2>
        <ExportMenu basename={`client-utilisation-${month}`} sheet="Client utilisation" columns={COLUMNS} rows={exportRowsData} />
      </div>
      <p className="text-xs text-og-sub">One row per client for {month}. Delivered is billable time; Utilisation is Delivered ÷ Authorised, and shows “—” when a client has no authorised time. Location is not shown because services are not recorded against one office.</p>
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-xs font-semibold text-og-sub">Search<input value={text} onChange={(e) => setText(e.target.value)} className={field} placeholder="Name, code or service" /></label>
        <label className="text-xs font-semibold text-og-sub">Service<select value={service} onChange={(e) => setService(e.target.value)} className={field}><option value="all">All services</option>{services.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
        <label className="text-xs font-semibold text-og-sub">Utilisation<select value={band} onChange={(e) => setBand(e.target.value as Band)} className={field}>{BANDS.map((b) => <option key={b.key} value={b.key}>{b.label}</option>)}</select></label>
        <label className="text-xs font-semibold text-og-sub">Sort by<select value={sort} onChange={(e) => setSort(e.target.value as SortKey)} className={field}>
          <option value="utilisation">Utilisation, lowest first</option><option value="available">Available, least first</option><option value="authorized">Authorised</option><option value="delivered">Delivered</option><option value="reserved">Scheduled / reserved</option><option value="name">Client name</option></select></label>
      </div>
      {q.isLoading ? <p className="text-sm text-og-sub">Loading clients…</p> : null}
      {q.isError ? <p data-testid="client-util-failed" className="text-sm text-red-700">Client utilisation could not be loaded. It is shown as unavailable, not as zero.</p> : null}
      {q.data && shown.length === 0 ? <p className="text-sm text-og-sub" data-testid="client-util-empty">No clients match.</p> : null}
      {shown.length > 0 ? (
        <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Client utilisation (scrolls sideways on small screens)">
          <table className="w-full min-w-[640px] border-collapse text-sm">
            <caption className="sr-only">Client utilisation for {month}</caption>
            <thead><tr className="border-b border-og-line text-left text-xs font-semibold text-og-sub"><th scope="col" className="py-1 pr-2">Client</th><th scope="col" className="px-2 py-1">Service</th><th scope="col" className="px-2 py-1 text-right">Authorised</th><th scope="col" className="px-2 py-1 text-right">Delivered</th><th scope="col" className="px-2 py-1 text-right">Scheduled / reserved</th><th scope="col" className="px-2 py-1 text-right">Available</th><th scope="col" className="px-2 py-1 text-right">Utilisation</th><th scope="col" className="py-1 pl-2"><span className="sr-only">Action</span></th></tr></thead>
            <tbody className="font-og-mono tabular-nums text-og-ink">
              {shown.map((r) => (
                <tr key={r.clientId} className="border-b border-og-line" data-testid="client-util-row">
                  <th scope="row" className="py-1 pr-2 text-left font-sans font-semibold">{clientLabel(r)}</th>
                  <td className="px-2 py-1 font-sans">{r.services}</td>
                  <td className="px-2 py-1 text-right">{formatDuration(r.authorized)}</td><td className="px-2 py-1 text-right">{formatDuration(r.delivered)}</td>
                  <td className="px-2 py-1 text-right">{formatDuration(r.reserved)}</td><td className="px-2 py-1 text-right">{formatDuration(r.available)}</td>
                  <td className="px-2 py-1 text-right">{percent(r.utilisation)}</td>
                  <td className="py-1 pl-2 text-right font-sans"><button type="button" aria-pressed={picked === r.clientId} onClick={() => setPicked(picked === r.clientId ? null : r.clientId)} className="min-h-11 text-sm font-semibold text-og-link underline md:min-h-8">Review<span className="sr-only"> scheduling for {clientLabel(r)}</span></button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {sel ? (
        <section aria-label="Review Scheduling Opportunity" data-testid="scheduling-review" className="space-y-1 rounded-md border border-og-line p-3 text-sm">
          <h3 className="font-semibold text-og-ink">Review Scheduling Opportunity: {clientLabel(sel)}</h3>
          <p className="text-og-sub">{sel.services}. Authorised {formatDuration(sel.authorized)}, delivered {formatDuration(sel.delivered)}, scheduled / reserved {formatDuration(sel.reserved)}, available {formatDuration(sel.available)} ({percent(sel.utilisation)} used).</p>
          <p className="text-og-sub">Open the calendar to see which days are covered or unfilled. Nothing is scheduled, called or messaged from here, and no reason for unused hours is stated because none is recorded.</p>
          <Link className="inline-flex min-h-11 items-center font-semibold text-og-link underline md:min-h-8" to={`/schedule?client=${encodeURIComponent(sel.clientId)}`}>Open calendar</Link>
        </section>
      ) : null}
    </Card>
  );
}
