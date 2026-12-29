// Client schedule report: every shift for ONE client in a date range, with coverage, printable and exportable (CSV / Excel).
// Read only. It uses the same shifts the Schedule page shows (GET /v1/shifts with the client and range); nothing here changes a shift.
// "Family copy" shows caregiver FIRST names only and no codes, so the page can be printed or sent to a family.
import { RecordOffice } from "./record-office";
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { Card } from "@carelik/ui";
import { useOrganization } from "@/providers/organization-provider";
import { clientName, useClients } from "./client-admin";
import { useAwsApi } from "./aws-workspace";
import { ExportMenu } from "./export-menu";
import { nameWithCode } from "./name-label";
import { dayLabel, hoursText, reportRows } from "./client-schedule-rows";
import type { Shift } from "./schedule-page";
import { InfoTip } from "./ui/info-tip";

const MAX_DAYS = 92;
const input = "mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-base";
const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
export function ClientScheduleReportPage() {
  const api = useAwsApi();
  const { activeOrganizationId, hasPermission } = useOrganization();
  const canRead = hasPermission("shifts.manage") || hasPermission("visits.read");
  const clients = useClients();
  const today = new Date();
  // The filters live in the address, so coming back from a shift (Back) shows the same report. replace: no history entry per keystroke.
  const [params, setParams] = useSearchParams();
  const setParam = (changes: Record<string, string | null>) => { const n = new URLSearchParams(params); for (const [k, v] of Object.entries(changes)) { if (v === null || v === "") n.delete(k); else n.set(k, v); } setParams(n, { replace: true }); };
  const DATE = /^\d{4}-\d{2}-\d{2}$/;
  const clientId = params.get("client") ?? "";
  const from = DATE.test(params.get("from") ?? "") ? params.get("from")! : isoDay(today);
  const to = DATE.test(params.get("to") ?? "") ? params.get("to")! : isoDay(addDays(today, 27));
  const family = params.get("family") === "1";
  const serviceId = params.get("service") ?? "";   // "" = all services; filters the rows, totals, print and both downloads together
  const setClientId = (v: string) => setParam({ client: v, service: null });
  const setFrom = (v: string) => setParam({ from: v });
  const setTo = (v: string) => setParam({ to: v });
  const setFamily = (v: boolean) => setParam({ family: v ? "1" : null });
  const setServiceId = (v: string) => setParam({ service: v });

  const days = Math.round((new Date(`${to}T12:00:00`).getTime() - new Date(`${from}T12:00:00`).getTime()) / 86_400_000) + 1;
  const rangeError = !from || !to ? "Choose both dates." : days < 1 ? "The end date is before the start date." : days > MAX_DAYS ? `Choose at most ${MAX_DAYS} days.` : "";
  const enabled = canRead && !!activeOrganizationId && !!clientId && !rangeError;
  const shifts = useQuery({
    queryKey: ["client-schedule-report", activeOrganizationId, clientId, from, to], enabled, retry: false,
    queryFn: async () => (await api.get<{ shifts: Shift[] }>("/v1/shifts", { organizationId: activeOrganizationId, clientId, from, to })).shifts,
  });
  const client = (clients.data ?? []).find((c) => c.clientId === clientId);
  const ofClient = useMemo(() => (shifts.data ?? []).filter((s) => s.clientId === clientId), [shifts.data, clientId]);
  const serviceChoices = useMemo(() => [...new Map(ofClient.filter((s) => s.serviceId).map((s) => [s.serviceId!, s.serviceName ?? s.serviceCode ?? "Service"])).entries()].sort((a, b) => a[1].localeCompare(b[1])), [ofClient]);
  const chosenService = serviceChoices.some(([id]) => id === serviceId) ? serviceId : "";
  const rows = useMemo(() => reportRows(chosenService ? ofClient.filter((s) => s.serviceId === chosenService) : ofClient, family), [ofClient, chosenService, family]);
  const title = !client ? "" : family ? (client.legalFirstName?.trim() || client.clientCode) : (clientName(client) ?? client.clientCode);
  const live = rows.filter((r) => !r.cancelled);
  const totals = { shifts: live.length, hours: live.reduce((t, r) => t + r.hours, 0), covered: live.filter((r) => r.covered).length, open: live.filter((r) => !r.covered).length };
  const COLUMNS = [["Date", "date"], ["Time", "time"], ["Hours", "hours", (v: unknown) => hoursText(Number(v))], ["Service", "service"], ["Caregiver", "caregiver"], ["Status", "status"]] as const;

  if (!canRead) return <p className="text-sm text-slate-600">You do not have access to schedules.</p>;
  return (
    <div className="space-y-4">
      <div className="print:hidden">
        <div className="flex items-center gap-1.5"><h1 className="text-xl font-semibold text-slate-950">Client schedule</h1><InfoTip label="About Client schedule">Every shift for one client in a date range, with who covers it. Every shift for one client in a date range, with who covers it. Print it or download it. Nothing here changes a shift.</InfoTip></div>
        <div className="mt-3 grid gap-3 sm:grid-cols-4">
          <label className="block text-sm font-medium text-slate-700 sm:col-span-2">Client
            <select className={input} value={clientId} onChange={(e) => setClientId(e.target.value)}>
              <option value="">Select client</option>
              {(clients.data ?? []).filter((c) => c.status === "active").map((c) => <option key={c.clientId} value={c.clientId}>{nameWithCode(clientName(c), c.clientCode, null)}</option>)}
            </select>
          </label>
          <label className="block text-sm font-medium text-slate-700 sm:col-span-4">Service
            <select className={input} value={chosenService} onChange={(e) => setServiceId(e.target.value)} disabled={!clientId}>
              <option value="">All services</option>
              {serviceChoices.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
          <label className="block text-sm font-medium text-slate-700">From<input className={input} type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
          <label className="block text-sm font-medium text-slate-700">To<input className={input} type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        </div>
        <label className="mt-3 flex min-h-[44px] items-center gap-2 text-sm text-slate-800"><input type="checkbox" className="h-5 w-5" checked={family} onChange={(e) => setFamily(e.target.checked)} />Family copy (client and caregiver first names only, no codes)</label>
        {rangeError ? <p role="alert" className="mt-2 text-sm text-red-700">{rangeError}</p> : null}
        <div className="mt-3 flex flex-wrap gap-2">
          <ExportMenu basename="client-schedule" sheet={chosenService ? `Client schedule - ${serviceChoices.find(([id]) => id === chosenService)?.[1]}` : "Client schedule"} columns={COLUMNS} rows={rows} disabled={rows.length === 0}
            notes={[...(family ? [] : [`Client: ${(() => { const c = (clients.data ?? []).find((x) => x.clientId === clientId); return c ? nameWithCode(clientName(c), c.clientCode, null) : ""; })()}`]), `Service: ${chosenService ? serviceChoices.find(([id]) => id === chosenService)?.[1] ?? "" : "All services"}`, `From: ${from}`, `To: ${to}`, ...(family ? ["Family copy: first names only"] : [])]} />
        </div>
      </div>

      {!clientId ? <p className="text-sm text-slate-700">Choose a client to see their schedule.</p> : null}
      {enabled && shifts.isLoading ? <p role="status" className="text-sm text-slate-700">Loading the schedule…</p> : null}
      {shifts.isError ? <p role="alert" className="text-sm text-red-700">The schedule could not be loaded. Check your connection and try again.</p> : null}
      {enabled && shifts.isSuccess && rows.length === 0 ? <p className="text-sm text-slate-700">No shifts for this client between these dates.</p> : null}
      {rows.length > 0 ? (
        <Card className="p-4">
          <div className="flex items-center gap-1.5"><h2 className="text-lg font-semibold text-slate-950" data-testid="report-title">{title}: schedule{chosenService ? ` (${serviceChoices.find(([id]) => id === chosenService)?.[1]})` : ""}</h2><InfoTip label="About this section">The shifts for the chosen client and dates.</InfoTip></div>
          <p className="text-sm text-slate-700">{dayLabel(from)} to {dayLabel(to)}</p>
          {family ? null : <RecordOffice clientId={clientId} />}
          <p className="mt-1 text-sm text-slate-900" data-testid="report-totals">{totals.shifts} shift{totals.shifts === 1 ? "" : "s"} · {hoursText(totals.hours)} hours · {totals.covered} covered · {totals.open} not covered yet</p>
          <div className="mt-3 overflow-x-auto">
            <table className="min-w-full text-left text-sm" aria-label="Client schedule">
              <thead><tr>{["Date", "Time", "Hours", "Service", "Caregiver", "Status"].map((h) => <th key={h} scope="col" className="whitespace-nowrap border-b border-slate-300 px-2 py-2 font-semibold">{h}</th>)}</tr></thead>
              <tbody>{rows.map((r, i) => (
                <tr key={i} className="align-top odd:bg-slate-50" data-testid="report-row">
                  <td className="px-2 py-1.5">{family ? r.date : <Link className="font-medium text-violet-800 underline print:text-inherit print:no-underline" data-testid="report-row-link" to={`/schedule?shift=${r.shiftId}&at=${encodeURIComponent(r.startsAt)}&client=${r.clientId}`}>{r.date}</Link>}</td><td className="whitespace-nowrap px-2 py-1.5">{r.time}</td><td className="px-2 py-1.5">{hoursText(r.hours)}</td>
                  <td className="px-2 py-1.5">{r.service}</td><td className="px-2 py-1.5">{r.caregiver || "Not covered yet"}</td><td className="px-2 py-1.5">{r.status}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        </Card>
      ) : null}
    </div>
  );
}
