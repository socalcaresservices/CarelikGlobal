// "Client utilisation" on the Dashboard: one row per client for the chosen scope (range, county, office, service, status, programme: see utilisation-scope.ts), with search, threshold bands and a sort.
// The rows it receives are ALREADY scoped, the same rows the KPI cards add up, so the table's totals always equal the cards.
// Selecting a row opens a Review Scheduling Opportunity panel with a link to that client's calendar. Nothing here calls, messages or schedules anyone.
import { ClientCaregiverFinder } from "./client-caregiver-finder";
import { monthWords } from "./recurring-format";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Card } from "@carelik/ui";
import { formatDuration } from "@/lib/service-verification";
import { useOrganization } from "@/providers/organization-provider";
import { ExportMenu } from "./export-menu";
import { HOURS_TERMS } from "./hours-terms";
import type { TaggedRow } from "./utilisation-scope";
import { clientLabel } from "./name-label";
import { BANDS, clientRows, inBand, type Band, type ClientUtilRow, type Figures } from "./client-utilisation-model";
import { percent } from "./utilisation-history-model";
import { InfoTip } from "./ui/info-tip";
import { HelpLine } from "./ui/help-line";
import { RecordOffice } from "./record-office";

type SortKey = "available" | "name" | "authorized" | "worked" | "verified" | "billable" | "reserved" | "left" | "over" | "utilisation";
const COLUMNS = [["Client", "client"], ["Service", "services"], ["Authorized (h)", "authorizedH"], ["Worked Hours (h)", "workedH"], ["Verified Hours (h)", "verifiedH"], ["Billable Hours (h)", "billableH"], ["Billing-Approved Hours (h)", "approvedH"], ["Scheduled / reserved in period (h)", "reservedH"], ["Available now (h)", "availNowH"], ["Historical unused (h)", "unusedH"], ["Over limit (h)", "overH"], ["Utilisation (verified)", "utilisationText"]] as const;
const h = (m: number | null) => (m === null ? "" : (m / 60).toFixed(1));
const dur = (m: number | null) => (m === null ? "—" : formatDuration(m));

function FigureCells({ f, showNow, showUnused }: { f: Figures; showNow: boolean; showUnused: boolean }) {
  return <>
    <td className="px-2 py-1 text-right">{dur(f.authorized)}</td><td className="px-2 py-1 text-right">{dur(f.worked)}</td><td className="px-2 py-1 text-right">{dur(f.verified)}</td>
    <td className="px-2 py-1 text-right">{dur(f.billable)}</td><td className="px-2 py-1 text-right">{dur(f.approved)}</td><td className="px-2 py-1 text-right">{dur(f.reserved)}</td>
    {showNow ? <td className="px-2 py-1 text-right">{dur(f.availNow)}</td> : null}{showUnused ? <td className="px-2 py-1 text-right">{dur(f.unused)}</td> : null}
    <td className={`px-2 py-1 text-right ${f.over > 0 ? "font-semibold text-red-700" : ""}`}>{f.over > 0 ? <span aria-hidden="true">● </span> : null}{dur(f.over)}</td>
    <td className="px-2 py-1 text-right">{percent(f.utilisation)}</td>
  </>;
}

export function ClientUtilisation({ rows, scopeLine, exportName, failedMonths, loading, current, months, blockReason }: { rows: readonly TaggedRow[]; scopeLine: string; exportName: string; failedMonths: readonly string[]; loading: boolean; current: string; months: readonly string[]; blockReason: string | null }) {
  const { hasPermission } = useOrganization();
  const [text, setText] = useState("");
  const [band, setBand] = useState<Band>("all");
  const [sort, setSort] = useState<SortKey>("utilisation");
  const [picked, setPicked] = useState<string | null>(null);
  const all = useMemo(() => clientRows(rows, "all", current), [rows, current]);
  const shown = useMemo(() => {
    const needle = text.trim().toLowerCase();
    const label = (r: ClientUtilRow) => clientLabel(r) ?? "";
    const list = all.filter((r) => inBand(r.utilisation, band) && (!needle || `${label(r)} ${r.clientCode} ${r.serviceNames}`.toLowerCase().includes(needle)));
    const key = (r: ClientUtilRow): number => sort === "utilisation" ? (r.utilisation ?? Infinity) : sort === "available" || sort === "left" ? r.availNow : sort === "over" ? -r.over : sort === "name" ? 0 : r[sort];
    return list.sort((a, b) => sort === "name" ? label(a).localeCompare(label(b)) : key(a) - key(b) || label(a).localeCompare(label(b)));
  }, [all, band, text, sort]);
  if (!hasPermission("visits.read")) return null;
  const showNow = months.includes(current);
  const showUnused = months.some((m) => m < current);
  const sel = shown.find((r) => r.clientId === picked) ?? null;
  const fig = (f: Figures) => ({ authorizedH: h(f.authorized), workedH: h(f.worked), verifiedH: h(f.verified), billableH: h(f.billable), approvedH: h(f.approved), reservedH: h(f.reserved), availNowH: h(f.availNow), unusedH: h(f.unused), overH: h(f.over), utilisationText: percent(f.utilisation) });
  const exportRowsData = shown.flatMap((r) => [{ client: clientLabel(r) ?? "", services: r.services.length > 1 ? "All services" : r.serviceNames, ...fig(r) }, ...(r.services.length > 1 ? r.services.map((x) => ({ client: clientLabel(r) ?? "", services: x.serviceName, ...fig(x) })) : [])]);
  const field = "block min-h-11 rounded-md border border-og-line bg-og-card px-2 text-base text-og-ink md:min-h-8 md:text-sm";
  return (
    <Card className="space-y-2 p-3" data-testid="client-utilisation">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5"><h2 className="text-base font-semibold text-og-ink">Client utilisation</h2><InfoTip label="About Client utilisation">Authorized, worked and verified hours for each client in the selected scope.</InfoTip></div>
        <ExportMenu basename={exportName} sheet="Client utilisation" columns={COLUMNS} rows={exportRowsData} notes={[`Filters: ${scopeLine}`, "Worked, Verified, Billable and Billing-Approved Hours are separate measures and are not added together.", "Available now is the current month only; Historical unused is completed months only."]} disabled={failedMonths.length > 0 || !!blockReason || shown.length === 0} />
      </div>
      <div data-testid="client-util-scope"><HelpLine>Scope: {scopeLine}. Search and the utilisation band narrow this table only.</HelpLine></div>
      <details className="text-xs text-og-sub" data-testid="client-util-definitions"><summary className="min-h-11 cursor-pointer py-2 font-semibold md:min-h-6 md:py-0">What each column means</summary>
        <ul className="list-disc space-y-0.5 pl-5">
          {(["worked", "verified", "billable", "approved"] as const).map((k) => <li key={k}><strong>{HOURS_TERMS[k].label}</strong>: {HOURS_TERMS[k].def}</li>)}
          <li>Billing-Approved Hours show “—” where your role cannot see them. Verification and billing approval are separate.</li>
          <li><strong>Available now</strong> is what is left to schedule in the current month. <strong>Historical unused</strong> is what was left at the end of completed months (cannot be scheduled any more; a current calculation, not a stored snapshot). The two are never added together. <strong>Over limit</strong> is worked out per authorization and never netted; a negative balance is shown as Over limit.</li>
          <li>Utilisation is Verified Hours ÷ Authorized, and “—” when there is no authorized time. A client with several services shows each service under the client’s totals. Over several months the figures are added month by month.</li>
        </ul></details>
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-xs font-semibold text-og-sub">Search<input value={text} onChange={(e) => setText(e.target.value)} className={field} placeholder="Name, code or service" /></label>
        <label className="text-xs font-semibold text-og-sub">Utilisation<select value={band} onChange={(e) => setBand(e.target.value as Band)} className={field}>{BANDS.map((b) => <option key={b.key} value={b.key}>{b.label}</option>)}</select></label>
        <label className="text-xs font-semibold text-og-sub">Sort by<select value={sort} onChange={(e) => setSort(e.target.value as SortKey)} className={field}>
          <option value="utilisation">Utilisation, lowest first</option><option value="available">Available now, least first</option><option value="authorized">Authorized</option><option value="verified">Verified Hours</option><option value="billable">Billable Hours</option><option value="reserved">Scheduled / reserved</option><option value="name">Client name</option></select></label>
      </div>
      {loading ? <p className="text-sm text-og-sub">Loading clients…</p> : null}
      {blockReason ? <p data-testid="client-util-blocked" className="text-sm text-red-700">{blockReason} No rows are shown and the export is switched off.</p> : null}
      {failedMonths.length > 0 ? <p data-testid="client-util-failed" className="text-sm text-red-700">Client utilisation could not be loaded for {failedMonths.map(monthWords).join(", ")}. The totals are unavailable, not zero, and the export is switched off.</p> : null}
      {!loading && failedMonths.length === 0 && !blockReason && shown.length === 0 ? <p className="text-sm text-og-sub" data-testid="client-util-empty">No clients match.</p> : null}
      {failedMonths.length === 0 && !blockReason && shown.length > 0 ? (
        <div className="relative max-w-full overflow-x-auto" tabIndex={0} role="region" aria-label="Client utilisation (scrolls sideways on small screens)">
          <table className="w-full min-w-[980px] border-collapse text-sm">
            <caption className="sr-only">Client utilisation for the selected scope</caption>
            <thead><tr className="border-b border-og-line text-left text-xs font-semibold text-og-sub"><th scope="col" className="py-1 pr-2">Client / service</th>{["Authorized", "Worked Hours", "Verified Hours", "Billable Hours", "Billing-Approved Hours", "Scheduled / reserved in period", ...(showNow ? ["Available now"] : []), ...(showUnused ? ["Historical unused"] : []), "Over limit", "Utilisation"].map((c) => <th key={c} scope="col" className="px-2 py-1 text-right">{c}</th>)}<th scope="col" className="py-1 pl-2"><span className="sr-only">Action</span></th></tr></thead>
            <tbody className="font-og-mono tabular-nums text-og-ink">
              {shown.flatMap((r) => [
                <tr key={r.clientId} className="border-b border-og-line" data-testid="client-util-row">
                  <th scope="row" className="py-1 pr-2 text-left font-sans font-semibold">{clientLabel(r)}<span className="block text-xs font-normal text-og-sub">{r.services.length > 1 ? `${r.services.length} services` : r.serviceNames}</span><RecordOffice clientId={r.clientId} code={r.clientCode} /></th>
                  <FigureCells f={r} showNow={showNow} showUnused={showUnused} />
                  <td className="whitespace-nowrap py-1 pl-2 text-right font-sans"><Link className="mr-3 inline-flex min-h-11 items-center text-sm font-semibold text-og-link underline md:min-h-8" to={`/schedule?client=${encodeURIComponent(r.clientId)}`} data-testid="client-util-calendar">Calendar<span className="sr-only"> for {clientLabel(r)}</span></Link><button type="button" aria-pressed={picked === r.clientId} onClick={() => setPicked(picked === r.clientId ? null : r.clientId)} className="min-h-11 text-sm font-semibold text-og-link underline md:min-h-8">Review<span className="sr-only"> scheduling for {clientLabel(r)}</span></button></td>
                </tr>,
                ...(r.services.length > 1 ? r.services.map((x) => (
                  <tr key={`${r.clientId}-${x.serviceId}`} className="border-b border-og-line bg-og-page/50 text-xs" data-testid="client-util-service-row">
                    <th scope="row" className="py-1 pl-4 pr-2 text-left font-sans font-normal">{x.serviceName}</th>
                    <FigureCells f={x} showNow={showNow} showUnused={showUnused} />
                    <td />
                  </tr>)) : []),
              ])}
            </tbody>
          </table>
        </div>
      ) : null}
      {sel ? (
        <section aria-label="Review Scheduling Opportunity" data-testid="scheduling-review" className="space-y-1 rounded-md border border-og-line p-3 text-sm">
          <div className="flex items-center gap-1.5"><h3 className="font-semibold text-og-ink">Review Scheduling Opportunity: {clientLabel(sel)}</h3><InfoTip label="About this section">The month&apos;s calendar for this client, to see covered and unfilled days.</InfoTip></div>
          <p className="text-og-sub">{sel.serviceNames}. Authorized {dur(sel.authorized)}, Worked Hours {dur(sel.worked)}, Verified Hours {dur(sel.verified)}, Billable Hours {dur(sel.billable)}, scheduled / reserved {dur(sel.reserved)}, available now {dur(sel.availNow)}, historical unused {dur(sel.unused)}{sel.over > 0 ? `, over limit ${dur(sel.over)}` : ""} ({percent(sel.utilisation)} verified).</p>
          <HelpLine>Open the calendar to see which days are covered or unfilled. Nothing is scheduled, called or messaged from here, and no reason for unused hours is stated because none is recorded.</HelpLine>
          <Link className="inline-flex min-h-11 items-center font-semibold text-og-link underline md:min-h-8" to={`/schedule?client=${encodeURIComponent(sel.clientId)}`}>Open calendar</Link>
          {/* C5.5: qualified caregivers for this client, from the same Care Match rule as the client page (C4.4). A suggestion only: nothing is assigned. */}
          <ClientCaregiverFinder clientId={sel.clientId} />
        </section>
      ) : null}
    </Card>
  );
}
